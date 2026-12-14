"""Pack OpenCV 4.12.0's profile Haar stumps without altering float32 coefficients."""
import xml.etree.ElementTree as ET,hashlib,struct,sys
from pathlib import Path
data=Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(data).hexdigest()=="b39a4a3be45539db146a7fc1d3e761a292c196eb88421185e6a615b3055e612d"
model=ET.fromstring(data).find("cascade")
features=[[list(map(float,rr.text.split())) for rr in f.find('rects')] for f in model.find("features")]
output=bytearray()
for stage in model.find("stages"):
    trees=stage.find("weakClassifiers")
    output.extend(struct.pack('<If',len(trees),float(stage.findtext('stageThreshold'))))
    for tree in trees:
        a,b,f,t=tree.findtext("internalNodes").split()
        rects=features[int(f)]
        assert (a,b)==('0','-1') and len(rects) in (2,3)
        output.extend(struct.pack('<fff',float(t),*map(float,tree.findtext('leafValues').split())))
        for x,y,w,h,weight in rects+[[0,0,0,0,0]]*(3-len(rects)):
            assert all(float(i).is_integer() for i in (x,y,w,h,weight))
            output.extend(struct.pack('<bbbbb',int(x),int(y),int(w),int(h),int(weight)))
(Path(__file__).resolve().parents[1]/"assets/vision/profile.bin").write_bytes(output)
