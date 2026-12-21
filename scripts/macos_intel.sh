#!/bin/bash
# Intel Macs need native conda-forge builds of the same two PyTorch packages.
# The shared launcher sources macos_tools.sh before calling this function.
clear_intel_backend() {
    local home=$1 prefix=$2 mamba torch vision pillow
    mamba=$home/tools/micromamba-2.10.0
    if [[ ! -e $mamba && ! -L $mamba ]]; then
        _clear_macos_install "$mamba" \
            'https://conda.anaconda.org/conda-forge/osx-64/micromamba-2.10.0-0.tar.bz2' \
            17b20c4271d65c030a5c86788f5ca86eb575187209f626edabdb8c6a875c6838 \
            bin/micromamba || return 1
    fi
    torch=$(sed -n 's/^torch==//p' backend/requirements-model.txt)
    vision=$(sed -n 's/^torchvision==//p' backend/requirements-model.txt)
    pillow=$(sed -n 's/^pillow==//p' backend/requirements.txt)
    if [[ -z $torch || -z $vision || -z $pillow ]]; then
        echo "Missing backend package versions. Extract the complete ZIP." >&2
        return 1
    fi
    # Keep the environment and package cache separate from any existing Conda installation.
    "$mamba/bin/micromamba" --no-rc --root-prefix "$home/mamba" create --yes \
        --prefix "$prefix" --platform osx-64 --override-channels \
        --channel https://conda.anaconda.org/conda-forge python=3.13 pip \
        "pytorch=$torch=cpu_generic*" "torchvision=$vision=cpu*" "pillow=$pillow"
}
