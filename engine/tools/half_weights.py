# Stores the ONNX weights as float16 (the original Demucs weights are float16 anyway) with Cast nodes back to float32.
import onnx, numpy as np, sys
from onnx import numpy_helper, helper, TensorProto
m = onnx.load(sys.argv[1])
g = m.graph
new_inits, casts = [], []
for t in g.initializer:
    if t.data_type == TensorProto.FLOAT and np.prod(t.dims) >= 1024:
        arr = numpy_helper.to_array(t).astype(np.float16)
        h = numpy_helper.from_array(arr, t.name + "__f16")
        new_inits.append(h)
        casts.append(helper.make_node("Cast", [h.name], [t.name], to=TensorProto.FLOAT, name=t.name + "__cast"))
    else:
        new_inits.append(t)
del g.initializer[:]
g.initializer.extend(new_inits)
nodes = list(g.node)
del g.node[:]
g.node.extend(casts + nodes)
onnx.save(m, sys.argv[2])
print("casts", len(casts))
