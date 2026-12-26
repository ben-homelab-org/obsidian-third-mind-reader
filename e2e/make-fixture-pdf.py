"""Writes fixtures/vault/Papers/fixture.pdf: two pages of plain text, one line per
text item, so pdf.js puts each line in its own text-layer div (the `pdfSel`
indices in the fixture note count those divs)."""
import pathlib

PAGES = [
    ["Policy gradient methods estimate the gradient of expected reward.",
     "The advantage function measures how much better an action is.",
     "Generalized advantage estimation trades bias against variance."],
    ["Page two discusses the value function baseline.",
     "A lower variance estimate needs fewer samples."],
]

def content(lines):
    ops = ["BT", "/F1 14 Tf", "72 720 Td"]
    for i, line in enumerate(lines):
        if i:
            ops.append("0 -24 Td")
        ops.append(f"({line}) Tj")
    ops.append("ET")
    return "\n".join(ops).encode()

objs = [b"<< /Type /Catalog /Pages 2 0 R >>", None,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
kids = []
for lines in PAGES:
    stream = content(lines)
    objs.append(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    objs.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                b"/Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>" % len(objs))
    kids.append(len(objs))
objs[1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (
    b" ".join(b"%d 0 R" % k for k in kids), len(kids))

out = bytearray(b"%PDF-1.4\n")
offsets = []
for n, body in enumerate(objs, 1):
    offsets.append(len(out))
    out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
xref = len(out)
out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
path = pathlib.Path(__file__).parent / "fixtures/vault/Papers/fixture.pdf"
path.write_bytes(out)
print(path, len(out))
