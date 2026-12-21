from __future__ import annotations

from io import BytesIO
from typing import TYPE_CHECKING

from PIL import Image, ImageOps, UnidentifiedImageError

from ml.decode import has_transparency, has_visible_detail, to_rgb

if TYPE_CHECKING:
    from starlette.requests import Request

ALLOWED_IMAGE_TYPES = {
    "image/jpeg": "JPEG",
    "image/png": "PNG",
}
MIN_IMAGE_SIDE = 64
SQUARE_SIDE = 256  # the centered square the models read (ml.preprocessing.SQUARE)


class ImageRequestError(ValueError):
    """Base class for safe image-request failures."""


class ImageTooLargeError(ImageRequestError):
    """Raised when an image exceeds the configured byte or pixel limit."""


class UnsupportedImageTypeError(ImageRequestError):
    """Raised when the declared or detected image type is unsupported."""


class MalformedImageError(ImageRequestError):
    """Raised when submitted bytes are not a complete decodable image."""


class PoorImageQualityError(ImageRequestError):
    """Raised when a valid image has too little visible detail for classification."""


def normalized_content_type(value: str | None) -> str:
    return (value or "").partition(";")[0].strip().lower()


async def read_image_body(request: Request, *, max_bytes: int) -> tuple[bytes, str]:
    """Enforce request limits while streaming. All image processing runs in the worker."""
    from starlette.requests import ClientDisconnect

    content_type = normalized_content_type(request.headers.get("content-type"))
    expected_format = ALLOWED_IMAGE_TYPES.get(content_type)
    if expected_format is None:
        raise UnsupportedImageTypeError("Submit a JPEG or PNG image.")

    content_length = request.headers.get("content-length")
    if content_length:
        try:
            declared_bytes = int(content_length)
        except ValueError as exc:
            raise ImageRequestError("The Content-Length header is invalid.") from exc
        if declared_bytes < 1:
            raise MalformedImageError("The image body is empty.")
        if declared_bytes > max_bytes:
            raise ImageTooLargeError("The image exceeds the upload size limit.")

    body = bytearray()
    try:
        async for chunk in request.stream():
            if not chunk:
                continue
            if len(body) + len(chunk) > max_bytes:
                raise ImageTooLargeError("The image exceeds the upload size limit.")
            body.extend(chunk)
    except ClientDisconnect as exc:
        raise ImageRequestError("The image upload was interrupted.") from exc

    if not body:
        raise MalformedImageError("The image body is empty.")

    return bytes(body), expected_format


def decode_image(image_bytes: bytes, *, expected_format: str, max_pixels: int) -> Image.Image:
    """Return only the validated sRGB pixels used for the quality checks."""
    try:
        with Image.open(BytesIO(image_bytes), formats=("JPEG", "PNG")) as image:
            if image.format != expected_format:
                raise UnsupportedImageTypeError(
                    "The image contents do not match the declared JPEG or PNG type."
                )
            width, height = image.size
            if width < 1 or height < 1:
                raise MalformedImageError("The image dimensions are invalid.")
            # Do not mutate process-wide warning filters from concurrent workers.
            if width * height > max_pixels or (
                Image.MAX_IMAGE_PIXELS is not None and width * height > Image.MAX_IMAGE_PIXELS
            ):
                raise ImageTooLargeError("The image exceeds the pixel limit.")
            if image.format == "JPEG":
                return validated_rgb(image)
            # Pillow verifies the chunk checksums up to IEND, stopping before
            # that chunk's own checksum. Require the complete final chunk too.
            if not image_bytes.endswith(b"\0\0\0\0IEND\xaeB\x60\x82"):
                raise MalformedImageError("The image is malformed or incomplete.")
            image.verify()
        # verify() consumes the stream without decoding pixels.
        with Image.open(BytesIO(image_bytes), formats=("PNG",)) as image:
            return validated_rgb(image)
    except (
        UnsupportedImageTypeError,
        ImageTooLargeError,
        MalformedImageError,
        PoorImageQualityError,
    ):
        raise
    except Image.DecompressionBombWarning as exc:
        raise ImageTooLargeError("The image exceeds the pixel limit.") from exc
    except Image.DecompressionBombError as exc:
        raise ImageTooLargeError("The image exceeds the pixel limit.") from exc
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        raise MalformedImageError("The image is malformed or incomplete.") from exc


def validated_rgb(image: Image.Image) -> Image.Image:
    image.load()
    if has_transparency(image):
        raise UnsupportedImageTypeError("Submit a JPEG or PNG without transparency.")
    width, height = image.size
    if min(width, height) < MIN_IMAGE_SIDE:
        raise PoorImageQualityError("The image is too small for this experiment.")

    # Decoded as the model decodes it (16-bit gray, color profiles), and judged on the whole photo
    # and on the centered square the model sees: a photo whose detail lies outside it is refused.
    rgb = to_rgb(image)
    center = ImageOps.fit(rgb, (SQUARE_SIDE, SQUARE_SIDE), Image.Resampling.BICUBIC)
    if not (has_visible_detail(rgb) and has_visible_detail(center)):
        raise PoorImageQualityError(
            "The image does not contain enough visible detail for this experiment."
        )
    return rgb
