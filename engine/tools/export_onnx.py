# Re-creates frontend/public/models/htdemucs-v1 from the PyTorch Demucs model (needs torch + demucs + onnx).
# python export_onnx.py && python half_weights.py htdemucs_core.onnx htdemucs.onnx
# then split -b 46000000 -d -a 1 htdemucs.onnx part  (and update manifest.json)
import math, torch, sys
from demucs.pretrained import get_model
from demucs.htdemucs import HTDemucs
from einops import rearrange

bag = get_model("htdemucs")
m = bag.models[0]
m.eval()
print(type(m), m.samplerate, m.segment, m.nfft, m.hop_length, m.sources, m.cac, len(bag.models), bag.weights)
L = int(m.segment * m.samplerate)
print("training_length", L)

class Core(torch.nn.Module):
    def __init__(self, m):
        super().__init__(); self.m = m
    def forward(self, mix, mag):
        self = self.m
        x = mag
        B, C, Fq, T = x.shape
        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = x.std(dim=(1, 2, 3), keepdim=True)
        x = (x - mean) / (1e-5 + std)
        xt = mix
        meant = xt.mean(dim=(1, 2), keepdim=True)
        stdt = xt.std(dim=(1, 2), keepdim=True)
        xt = (xt - meant) / (1e-5 + stdt)
        saved = []; saved_t = []; lengths = []; lengths_t = []
        for idx, encode in enumerate(self.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(self.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = self.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and self.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = self.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + self.freq_emb_scale * emb
            saved.append(x)
        if self.crosstransformer:
            if self.bottom_channels:
                b, c, f, t = x.shape
                x = rearrange(x, "b c f t-> b c (f t)")
                x = self.channel_upsampler(x)
                x = rearrange(x, "b c (f t)-> b c f t", f=f)
                xt = self.channel_upsampler_t(xt)
            x, xt = self.crosstransformer(x, xt)
            if self.bottom_channels:
                x = rearrange(x, "b c f t-> b c (f t)")
                x = self.channel_downsampler(x)
                x = rearrange(x, "b c (f t)-> b c f t", f=f)
                xt = self.channel_downsampler_t(xt)
        for idx, decode in enumerate(self.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))
            offset = self.depth - len(self.tdecoder)
            if idx >= offset:
                tdec = self.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip, length_t)
        S = len(self.sources)
        x = x.view(B, S, -1, Fq, T)
        x = x * std[:, None] + mean[:, None]
        xt = xt.view(B, S, -1, mix.shape[-1])
        xt = xt * stdt[:, None] + meant[:, None]
        return x, xt

torch.backends.mha.set_fastpath_enabled(False)
core = Core(m).eval()
mix = torch.randn(1, 2, L) * 0.1
z = m._spec(mix); mag = m._magnitude(z)
print("mag", mag.shape)
with torch.no_grad():
    ref = m(mix)
    x, xt = core(mix, mag)
    zout = m._mask(z, x)
    out = m._ispec(zout, L) + xt
    print("max diff core vs model", (out - ref).abs().max().item())
    torch.onnx.export(core, (mix, mag), "htdemucs_core.onnx", input_names=["mix", "mag"], output_names=["spec", "wave"], opset_version=17, dynamo=False)
torch.save({"mix": mix, "mag": mag, "spec": x, "wave": xt, "ref": ref}, "ref.pt")
