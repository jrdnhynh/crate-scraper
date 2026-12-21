"""Used by gpu-setup.bat / start scripts: exit 0 if PyTorch can really compute on the GPU.
Prints one line explaining the result."""
import sys

try:
    import torch
except Exception as e:  # noqa: BLE001
    msg = str(e)
    if "Application Control" in msg or "4551" in msg:
        print("BLOCKED: Windows Smart App Control blocked PyTorch.")
        sys.exit(3)
    print(f"FAIL: PyTorch could not load ({e.__class__.__name__}: {e})")
    sys.exit(2)

if torch.version.cuda is None:
    print(f"CPU: PyTorch {torch.__version__} is the CPU-only version.")
    sys.exit(1)
if not torch.cuda.is_available():
    print(f"FAIL: PyTorch {torch.__version__} (CUDA {torch.version.cuda}) can't see the GPU. Try updating the NVIDIA driver.")
    sys.exit(1)
try:
    x = torch.ones(256, 256, device="cuda")
    float((x @ x).sum().item())
except Exception as e:  # noqa: BLE001
    print(f"FAIL: PyTorch {torch.__version__} (CUDA {torch.version.cuda}) can't run on {torch.cuda.get_device_name(0)}: {e}")
    sys.exit(1)
print(f"OK: {torch.cuda.get_device_name(0)} works with PyTorch {torch.__version__} (CUDA {torch.version.cuda}).")
