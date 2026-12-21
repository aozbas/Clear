"""How a photo becomes the model's input. One definition, used by training and by the backend.

model.json names the preprocessing of the served model; inference_transform turns that name into
the function that serves it.
"""

from collections.abc import Callable

import torch
from PIL import Image, ImageOps
from torchvision import transforms

from ml.decode import to_rgb

IMAGENET_MEAN = [0.485, 0.456, 0.406]
IMAGENET_STD = [0.229, 0.224, 0.225]
SQUARE = 256
INPUT = 224
RESIZE_224 = "resize_224_imagenet_normalization"
CENTER_SQUARE = f"center_square_{SQUARE}_resize_{INPUT}_imagenet_normalization"
PREPROCESSINGS = (RESIZE_224, CENTER_SQUARE)


def center_square(image: Image.Image, size: int = SQUARE) -> Image.Image:
    """The largest centered square of the photo, resized to `size` x `size`."""
    return ImageOps.fit(to_rgb(image), (size, size), Image.Resampling.BICUBIC)


def normalize_224() -> transforms.Compose:
    """Resize to INPUT x INPUT, then the ImageNet normalization."""
    return transforms.Compose(
        [
            transforms.Resize((INPUT, INPUT), antialias=True),
            transforms.ToTensor(),
            transforms.Normalize(mean=IMAGENET_MEAN, std=IMAGENET_STD),
        ]
    )


def inference_transform(name: str) -> Callable[[Image.Image], torch.Tensor]:
    """The function that turns one RGB photo into the input tensor of the model named `name`."""
    if name == RESIZE_224:
        return get_transforms("val")
    if name == CENTER_SQUARE:
        return transforms.Compose([center_square, normalize_224()])
    raise ValueError(f"Unknown preprocessing {name!r}; choose from {PREPROCESSINGS}.")


def get_transforms(split: str) -> transforms.Compose:
    """The placeholder model's preprocessing (resize the whole photo to 224 x 224)."""
    normalize = transforms.Normalize(mean=IMAGENET_MEAN, std=IMAGENET_STD)
    if split == "train":
        return transforms.Compose(
            [
                transforms.Resize((224, 224)),
                transforms.RandomHorizontalFlip(),
                transforms.ToTensor(),
                normalize,
            ]
        )
    return transforms.Compose(
        [
            transforms.Resize((224, 224)),
            transforms.ToTensor(),
            normalize,
        ]
    )
