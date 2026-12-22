"""Text extraction and analysis."""
import os, re, io, math, difflib, datetime as dt
from collections import Counter
import fitz, docx, requests, pytesseract
from PIL import Image, ImageFilter, ImageStat

if os.name == "nt":  # default Windows install path of Tesseract
    exe = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    if os.path.exists(exe): pytesseract.pytesseract.tesseract_cmd = exe

STOP = set("the a an and or of to in is are was for on with this that my me find show get what from by at be as it i your document file".split())
CATS = {
 "Education": "marksheet semester university college grade cgpa sgpa exam student syllabus assignment",
 "Finance": "invoice receipt bank salary tax payment amount balance account gst fee",
 "Certificates": "certificate certify awarded completion achievement participation course",
 "Projects": "project abstract methodology implementation objective module design report",
 "Personal": "passport aadhaar licence license birth address resume identity insurance medical"}

def words(t): return [w for w in re.findall(r"[a-z0-9\u0B80-\u0BFF]+", t.lower()) if w not in STOP and len(w) > 1]

def extract(path, ext):
    """Return (text, health)."""
    try:
        if ext == "txt":
            text = open(path, encoding="utf-8", errors="ignore").read()
        elif ext == "docx":
            d = docx.Document(path)
            text = "\n".join([p.text for p in d.paragraphs] + [c.text for t in d.tables for r in t.rows for c in r.cells])
        elif ext == "pdf":
            text = ""
            with fitz.open(path) as pdf:
                for i, page in enumerate(pdf):
                    t = page.get_text()
                    if not t.strip() and i < 30:  # scanned page: OCR it
                        t = ocr(Image.open(io.BytesIO(page.get_pixmap(dpi=200).tobytes("png"))))
                    text += t + "\n"
        elif ext in ("png", "jpg", "jpeg"):
            img = Image.open(path); img.load()
            gray = img.convert("L"); gray.thumbnail((1000, 1000))
            sharp = ImageStat.Stat(gray.filter(ImageFilter.FIND_EDGES)).var[0]
            text = ocr(img)
            if sharp < 100: return text, "Possibly blurry"
        else:
            return "", "Text not supported (save .doc as .docx)"
        return text, "Good" if text.strip() else "Unreadable"
    except Exception:
        return "", "Corrupted or unreadable"

_engine = None

def ocr(img):
    """Tesseract if installed, otherwise RapidOCR (comes with pip, nothing else to install)."""
    global _engine
    try: return pytesseract.image_to_string(img)
    except Exception: pass
    try:
        if _engine is None:
            from rapidocr import RapidOCR
            _engine = RapidOCR()
        return "\n".join(_engine(img.convert("RGB")).txts or [])
    except Exception as e:
        print("OCR failed:", e)
        return ""

def classify(text, name):
    found = Counter(words(name + " " + text))
    scores = {c: sum(min(found[k], 3) for k in v.split()) for c, v in CATS.items()}
    best = max(scores, key=scores.get)
    return best if scores[best] else "Others"

def tags(text):
    return ",".join(w for w, _ in Counter(w for w in words(text) if len(w) > 3 and not w.isdigit()).most_common(6))

def expiry(text):
    m = re.search(r"(?:expiry|expires|valid\s*(?:until|till|upto|up to))(?:\s*(?:date|on))?\s*[:\-]?\s*(\d{4}-\d\d-\d\d|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}|\d{1,2} [A-Za-z]+,? \d{4})", text, re.I)
    if not m: return None
    s = m[1].replace(",", "")
    for f in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d %B %Y", "%d %b %Y"):
        try: return dt.datetime.strptime(s, f).date().isoformat()
        except ValueError: pass

SYN = [{"marksheet", "marks", "grade", "result"}, {"certificate", "certification"}, {"license", "licence", "driving"},
       {"invoice", "bill", "receipt"}, {"resume", "cv"}, {"1st", "first"}, {"2nd", "second"}, {"3rd", "third"}, {"4th", "fourth", "final"}]

def rank(query, docs):
    """TF-IDF style ranking that also matches synonyms and small spelling mistakes."""
    bags = [Counter(words(f"{d['name']} {d['name']} {d['tags']} {d['category']} {d['text']}")) for d in docs]
    vocab = set().union(*bags) if bags else set()
    terms = []
    typed = re.findall(r"[a-z0-9\u0B80-\u0BFF]+", query.lower().replace("mark sheet", "marksheet"))
    for w in set(typed) - STOP:
        t = {w}.union(*[s for s in SYN if w in s])
        t.update(v for v in vocab if v.startswith(w))  # match while the word is still being typed
        if len(w) > 3: t.update(difflib.get_close_matches(w, vocab, 3, 0.8))
        terms.append(t)
    scored = []
    for d, b in zip(docs, bags):
        score, hit = 0, None
        for group in terms:
            found = [w for w in group if b[w]]
            if found:
                score += max((1 + math.log(b[w])) * math.log(1 + len(docs) / sum(1 for x in bags if w in x)) for w in found)
                hit = hit or next((l.strip() for l in d["text"].splitlines() if set(words(l)) & set(found)), None)
        if score: scored.append((score, d | {"snippet": (hit or "Matched name or tags")[:120]}))
    return [d for _, d in sorted(scored, key=lambda x: -x[0])]

def keylines(text, n=4):
    """The n most representative lines, in their original order."""
    lines = [l.strip() for l in re.split(r"\n+|(?<=[.!?])\s+", text) if len(l.split()) > 2]
    freq = Counter(words(text))
    best = sorted(range(len(lines)), key=lambda i: -sum(freq[w] for w in words(lines[i])) / (len(words(lines[i])) + 3))[:n]
    return [lines[i][:200] for i in sorted(best)]

def summaries(text):
    """Short and detailed summaries picked from the document's own sentences."""
    total = len([l for l in re.split(r"\n+|(?<=[.!?])\s+", text) if len(l.split()) > 2])
    return keylines(text, 3), " ".join(keylines(text, max(5, min(25, total * 6 // 10))))

def gemini(prompt):
    key = os.getenv("GEMINI_API_KEY")
    if not key: raise RuntimeError("Set GEMINI_API_KEY to use summaries and questions (see README).")
    model = os.getenv("GEMINI_MODEL", "gemini-flash-latest")
    r = requests.post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": key}, json={"contents": [{"parts": [{"text": prompt}]}]}, timeout=60)
    if not r.ok: raise RuntimeError(f"Gemini request failed ({r.status_code}). Check your key and model.")
    return r.json()["candidates"][0]["content"]["parts"][0]["text"]
