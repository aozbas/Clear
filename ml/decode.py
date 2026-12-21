"""How every photo is decoded to 8-bit sRGB: when it is packed for training and when the backend
serves it. Plain Pillow, no torch, so the data builders and the backend share one definition
(the backend's CI has no numpy).

- A 16-bit grayscale PNG (mode I;16 or I) is scaled to 8 bits; Pillow's own convert would clip
  it to almost all white.
- A photo with an embedded color profile that is not sRGB (Adobe RGB, Display P3 from an iPhone,
  CMYK, ...) is converted to sRGB, so its colors mean what they mean in the sRGB training photos.
  sRGB profiles are left alone (the conversion would only add rounding), as is a profile Pillow
  cannot read.
- Anything else is Pillow's convert("RGB"), as before. No EXIF rotation, as before.

has_visible_detail is the backend's image-quality rule, used on the square the model sees too.
"""

from __future__ import annotations

import io

from PIL import Image, ImageCms, ImageOps, ImageStat

MIN_LUMINANCE_MEAN = 3.0
MAX_LUMINANCE_MEAN = 252.0
MIN_LUMINANCE_STANDARD_DEVIATION = 1.0
QUALITY_THUMBNAIL_SIZE = (64, 64)
SQUARE = 256
_SRGB = ImageCms.createProfile("sRGB")
_SIXTEEN_BIT_GRAY = ("I", "I;16", "I;16B", "I;16L", "I;16N")


def _profile(image: Image.Image) -> ImageCms.ImageCmsProfile | None:
    """The photo's embedded profile when it is a readable, non-sRGB one; else None."""
    data = image.info.get("icc_profile")
    if not data:
        return None
    try:
        profile = ImageCms.ImageCmsProfile(io.BytesIO(data))
        description = ImageCms.getProfileDescription(profile)
    except (OSError, ImageCms.PyCMSError, TypeError, ValueError):
        return None
    return None if "srgb" in description.lower() else profile


def to_rgb(image: Image.Image) -> Image.Image:
    """The photo as 8-bit sRGB."""
    if image.mode in _SIXTEEN_BIT_GRAY:
        return image.convert("I").point(lambda value: value / 256).convert("L").convert("RGB")
    profile = _profile(image)
    if profile is not None:
        source = image
        if image.mode not in ("RGB", "CMYK", "L"):
            source = image.convert("RGB")  # e.g. RGBA or P: the profile describes the colors
        try:
            return ImageCms.profileToProfile(source, profile, _SRGB, outputMode="RGB")
        except ImageCms.PyCMSError:
            pass  # a profile that does not fit the pixels: use them as they are
    return image.convert("RGB")


def has_transparency(image: Image.Image) -> bool:
    """Match the API policy for PNG transparency keys and partially transparent pixels."""
    return "transparency" in image.info or (
        "A" in image.getbands() and image.getchannel("A").getextrema()[0] < 255
    )


def square(image: Image.Image) -> Image.Image:
    """The center square used in the classifier, gate and content checks, without torch."""
    if has_transparency(image):
        raise ValueError("Cannot pack a photo with transparency.")
    return ImageOps.fit(to_rgb(image), (SQUARE, SQUARE), Image.Resampling.BICUBIC)


def has_visible_detail(image: Image.Image) -> bool:
    """False for a nearly black, nearly white, or flat picture."""
    luminance = image.convert("L")
    luminance.thumbnail(QUALITY_THUMBNAIL_SIZE, Image.Resampling.BILINEAR)
    statistics = ImageStat.Stat(luminance)
    mean = float(statistics.mean[0])
    deviation = float(statistics.stddev[0])
    return (
        MIN_LUMINANCE_MEAN < mean < MAX_LUMINANCE_MEAN
        and deviation > MIN_LUMINANCE_STANDARD_DEVIATION
    )
