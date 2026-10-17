"""Text helpers: tokenizing, chunking. Dependency-free."""
import re

STOP = set("""a an and are as at be but by for from has have in into is it its of on or that the their this to was were will with
you your our we they them these those can could should would also such than then there which who what when where how not no
app apps application platform system tool tools project projects using use used uses based allow allows help helps make makes
new via etc like get gets able include includes including feature features users user people""".split())

_TOKEN = re.compile(r"[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]")


def tokenize(text: str) -> list[str]:
    return [t.rstrip(".") for t in _TOKEN.findall((text or "").lower())]


def content_tokens(text: str) -> list[str]:
    return [t for t in tokenize(text) if t not in STOP and len(t) > 1 and not t.isdigit()]


def chunk_text(text: str, target: int = 700, max_chunks: int = 24) -> list[str]:
    """Split markdown-ish text into paragraph-aligned chunks of roughly `target` characters."""
    text = (text or "").strip()
    if not text:
        return []
    paras = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    chunks: list[str] = []
    cur = ""
    for p in paras:
        while len(p) > target * 1.6:  # very long paragraph: hard split on sentence/space
            cut = p.rfind(". ", 0, target)
            cut = cut + 1 if cut > target // 2 else p.rfind(" ", 0, target)
            cut = cut if cut > 0 else target
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(p[:cut].strip())
            p = p[cut:].strip()
        if cur and len(cur) + len(p) + 2 > target:
            chunks.append(cur)
            cur = p
        else:
            cur = f"{cur}\n\n{p}" if cur else p
    if cur:
        chunks.append(cur)
    chunks = [c for c in chunks if len(c) >= 20]
    return chunks[:max_chunks]
