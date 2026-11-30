"""Read the NIV PDFs' text layer straight into verses.

  python -I parse_niv.py 1984 a.txt out.json
  python -I parse_niv.py 2011 b.txt out.json

Verse numbers sit glued to the first word ("15Then ..."). The 1984 file has one verse per line and
chapters restart at 1; the 2011 file has "Genesis 1" chapter lines, paragraphs with several verses,
section headings and footnote letters ("animals,a").
"""
import gzip, json, os, re, sys

edition, src, out = sys.argv[1], sys.argv[2], sys.argv[3]
guide = json.load(gzip.open(r"C:\Users\timmy\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\scratch-workspaces\ae64d2fd-7eb8-4ef3-a3b5-7425761d7ae5\3f30490d-f2fa-49f2-9e6d-2ec42582bf2e\scratch-2026-10-15-04c3f6\shine-worship\bibles\BSB.json.gz", "rt", encoding="utf-8"))
kjv = json.load(gzip.open(r"C:\Users\timmy\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\scratch-workspaces\ae64d2fd-7eb8-4ef3-a3b5-7425761d7ae5\3f30490d-f2fa-49f2-9e6d-2ec42582bf2e\scratch-2026-10-15-04c3f6\shine-worship\bibles\KJV.json.gz", "rt", encoding="utf-8"))
NAMES = [b["name"] for b in guide["books"]]
COUNTS = [[len(c["verses"]) for c in b["chapters"]] for b in guide["books"]]

def key(name):
    """'1st Samuel' / 'I Samuel' / '1 st Peter' / 'Revelation of John' -> comparable key."""
    n = name.lower().replace("revelation of john", "revelation").replace("song of songs", "song of solomon")
    n = re.sub(r"^psalm\b", "psalms", n)
    n = re.sub(r"\b(1|i)\s*(st)?\b", "1", n); n = re.sub(r"\b(2|ii)\s*(nd)?\b", "2", n); n = re.sub(r"\b(3|iii)\s*(rd)?\b", "3", n)
    return re.sub(r"[^a-z0-9]", "", n)
BOOK_KEYS = [key(n) for n in NAMES]

words = set()
for bib in (guide, kjv):
    for b in bib["books"]:
        for c in b["chapters"]:
            for v in c["verses"]:
                words.update(re.findall(r"[a-z]+", v["text"].lower()))

text = open(src, encoding="utf-8", errors="replace").read().replace("\u00ad", "").replace("\f", "\n")
lines = [l.strip() for l in text.split("\n")]
verses = {}  # (book, chapter, verse) -> text
book, chapter, last = -1, 0, 0

def put(b, c, v, t):
    k = (b, c, v)
    verses[k] = (verses.get(k, "") + " " + t).strip()

def strip_footnotes(t):
    # "animals,a and" -> "animals, and";  "descendantsc" -> "descendants" when that makes a real word
    t = re.sub(r"(?<=[,.;:!?\"”’)\]])[a-h](?=\s|$)", "", t)
    def fix(m):
        w = m.group(0)
        core = re.sub(r"[^A-Za-z]", "", w)
        if len(core) > 3 and core.lower() not in words and core[:-1].lower() in words and core[-1] in "abcdefgh":
            i = w.rfind(core[-1])
            return w[:i] + w[i + 1:]
        return w
    return re.sub(r"\S+", fix, t)

# The guide's verse list, walked in step with the file.
FLAT = [(b, c, v) for b in range(66) for c, n in enumerate(COUNTS[b], start=1) for v in range(1, n + 1)]
INDEX = {k: i for i, k in enumerate(FLAT)}
cur = None  # index into FLAT of the verse being filled

def stems(t):
    return {w[:4] for w in re.findall(r"[a-z]+", t.lower()) if len(w) > 3}
GUIDE_STEMS = []
for bg, bk in zip(guide["books"], kjv["books"]):
    for cg, ck in zip(bg["chapters"], bk["chapters"]):
        kv = {v["verse"]: v["text"] for v in ck["verses"]}
        for v in cg["verses"]:
            GUIDE_STEMS.append(stems(v["text"] + " " + kv.get(v["verse"], "")))
if len(GUIDE_STEMS) != len(FLAT):
    GUIDE_STEMS = None

def fit(j, text):
    """How well a piece of text matches guide verse j (share of its longer words found there)."""
    if GUIDE_STEMS is None:
        return 0.0
    s = stems(text)
    return len(s & GUIDE_STEMS[j]) / len(s) if s else 0.0

def place_rules(n, chapter_marker=False, window=80, text=""):
    """Where does verse number n belong? Candidates: a gap with that number in this chapter, the
    previous or the next chapter (blocks get printed out of order, even across chapter breaks), the
    next chapter's first verse when n is its chapter number ("2Thus the heavens ..." is Genesis 2:1),
    or the nearest verse n ahead. With several candidates, the wording decides."""
    global cur
    if cur is None:
        return 0 if n == 1 else None
    b, c, v = FLAT[cur]
    cands = []
    simple = True  # the plain rules; place() below adds the wording check on top
    for (bb, cc) in (((b, c), (b, c - 1), (b, c + 1), (b + 1, 1)) if not simple else ()):
        k = INDEX.get((bb, cc, n))
        if k is not None and (bb, cc, n) not in verses and k != cur and abs(k - cur) < 250:
            cands.append(k)
    nxt_c = (b, c + 1) if INDEX.get((b, c + 1, 1)) is not None else None
    if not simple and chapter_marker and nxt_c and n == c + 1 and (b, c + 1, 1) not in verses:
        cands.append(INDEX[(b, c + 1, 1)])
    cands = list(dict.fromkeys(cands))
    if len(cands) > 1 and text:
        scored = sorted(cands, key=lambda k: (-fit(k, text), abs(k - cur)))
        if fit(scored[0], text) > 0:
            return scored[0]
    if len(cands) == 1:
        return cands[0]
    if len(cands) > 1:
        return min(cands, key=lambda k: abs(k - cur))
    k = INDEX.get((b, c, n))
    if k is not None and n != v and (b, c, n) not in verses:
        return k
    nxt = (b, c + 1) if INDEX.get((b, c + 1, 1)) is not None else (b + 1, 1)
    # the next chapter's number in front of its first verse comes first
    if chapter_marker and nxt[0] == b and n == nxt[1] and (b, nxt[1], 1) not in verses:
        return INDEX[(b, nxt[1], 1)]
    # a block of the next chapter printed early (Psalm 2:4-11 before the "PSALM 2" heading)
    k = INDEX.get((nxt[0], nxt[1], n))
    if k is not None and n > 3 and (nxt[0], nxt[1], n) not in verses and (b, c, n) in verses:
        return k
    for j in range(cur + 1, min(len(FLAT), cur + window)):
        b2, c2, v2 = FLAT[j]
        if v2 == n and (b2, c2) != (b, c):
            # skipping into another chapter only to its first verses or as its chapter number
            pass
        if v2 == n and (b2, c2) == (b, c):
            return j
        if v2 == 1 and (b2, c2) != (b, c) and chapter_marker and n == c2 and (b2 == b or c2 == 1):
            return j
        if v2 == n and (b2, c2) != (b, c) and n <= 3:
            return j
    return None

forced = None

def expected_next():
    """Verse numbers that would come next: the following verse, or a new chapter's number."""
    if cur is None:
        return {1}
    out = set()
    if cur + 1 < len(FLAT):
        b, c, v = FLAT[cur + 1]
        out.add(v)
        if v == 1:
            out.add(c)
    return out

def leading_number(seg):
    """'24500 shekels' -> (24, '500 shekels'); '3372,000 cattle' -> (33, '72,000 cattle').
    Prefer the split that gives the verse number expected next."""
    digits = re.match(r"^\d+", seg).group(0)
    options = []
    for k in (1, 2, 3):
        if k <= len(digits):
            n = int(digits[:k]); rest = seg[k:]
            if rest[:1] in (",",) and k == len(digits):
                continue
            if re.match(r"^\d+[A-Za-z]", rest):
                continue  # "10Let" must not become 1 + "0Let"
            options.append((n, rest.strip()))
    exp = expected_next()
    for n, rest in reversed(options):  # longest first: "14Then" at a chapter start is chapter 14
        if n in exp:
            return n, rest
    # otherwise the longest number that is followed by a word
    m = re.match(r"^(\d{1,3})(?=\D)(.*)$", seg)
    return (int(m.group(1)), m.group(2).strip()) if m else (None, seg)

def split_inline(l):
    """Split before glued verse numbers inside a line when they are the next expected verse."""
    out, start = [], 0
    for m in re.finditer(r"(?<=\s)(\d{1,3})(?=[A-Za-z\"“‘(\[])", l):
        out.append(l[start:m.start()].strip())
        start = m.start()
    out.append(l[start:].strip())
    out = [s for s in out if s]
    # keep a split only when its number fits the sequence (a simple walk with a copy of the state)
    merged, cur_n = [], None
    for s in out:
        if merged and re.match(r"^\d", s) and not re.match(r"^\d", merged[-1]) is None:
            pass
        merged.append(s)
    return merged

def place(n, chapter_marker=False, window=80, text=""):
    """The plain rules decide, unless the wording says clearly that the verse belongs elsewhere nearby
    (a block printed across a chapter break, e.g. 1 Thessalonians 1:5-8 after chapter 2 began)."""
    d = place_rules(n, chapter_marker, window)
    if os.environ.get("NOFIT") or not text or cur is None or GUIDE_STEMS is None:
        return d
    b, c, v = FLAT[cur]
    alts = []
    for (bb, cc) in ((b, c), (b, c - 1), (b, c + 1), (b + 1, 1)):
        k = INDEX.get((bb, cc, n))
        if k is not None and (bb, cc, n) not in verses and k != d:
            alts.append(k)
    if chapter_marker and INDEX.get((b, c + 1, 1)) is not None and n == c + 1 and (b, c + 1, 1) not in verses:
        alts.append(INDEX[(b, c + 1, 1)])
    if not alts or len(stems(text)) < 3:
        return d
    fd = fit(d, text) if d is not None else 0.0
    best = max(alts, key=lambda k: fit(k, text))
    fb = fit(best, text)
    if fb >= 0.6 and fd < 0.3 and fb - fd >= 0.4:
        return best
    return d

if edition == "1984":
    started = False
    pending_book = None
    for l in lines:
        if not l:
            continue
        k = key(l)
        nb = book + 1
        if nb < 66 and k == BOOK_KEYS[nb] and (started or nb == 0):
            # the table of contents lists all names on one line, so a book title is a line of its own
            book, chapter, last = nb, 0, 0
            started = True
            continue
        if not started:
            continue
        # "PSALM 23" headings: the next verse 1 starts that psalm
        pm = re.match(r"^PSALM\s+(\d{1,3})$", l, re.I)
        if pm and cur is not None:
            forced = INDEX.get((BOOK_KEYS.index('psalms'), int(pm.group(1)), 1))
            continue
        # A line can hold several verses ("5of Arah 775 6of Pahath-Moab ..."): split where the next
        # expected verse number is glued to a word.
        for seg in split_inline(l):
            m = re.match(r"^(\d{1,4})(.*)$", seg)
            if m and not re.match(r"^\d{1,3},\d{3}\b", seg):
                n, rest = leading_number(seg)
                if n is not None and forced is not None and n == 1:
                    cur, forced = forced, None
                    put(*FLAT[cur], rest)
                    continue
                pos = place(n, chapter_marker=True, text=rest) if n is not None else None
                if pos is None:
                    if cur is not None:
                        put(*FLAT[cur], seg)
                    continue
                cur = pos
                put(*FLAT[cur], rest)
            elif cur is not None:
                put(*FLAT[cur], seg)
elif os.environ.get("HEAD"):
    # 2011, heading-led variant: trust a "Book N" heading when it is the next chapter (or the next
    # book's chapter 1), and take verse numbers in order within the chapter
    started = False
    hb, hc, last = -1, 0, 0
    small = {"of", "the", "and", "to", "in", "a", "an", "for", "on", "at", "by", "with", "from", "his", "her", "their", "is", "are", "over", "against", "about", "as", "into", "out", "up"}
    for l in lines:
        if not l:
            continue
        m = re.match(r"^(.+?)\s+(\d{1,3})[a-z]?$", l)
        if m and key(m.group(1)) in BOOK_KEYS:
            b = BOOK_KEYS.index(key(m.group(1))); c = int(m.group(2))
            if (not started and b == 0 and c == 1) or (started and ((b == hb and c > hc) or (b > hb and b <= hb + 2))):
                started, hb, hc, last = True, b, c, 0
            continue
        if not started or key(l) in BOOK_KEYS or re.match(r"^[a-z]{1,2} \d{1,3}:\d{1,3}[ ,-]", l):
            continue
        ws = l.split()
        if not re.match(r"^\[?\d", l) and len(ws) <= 9 and not re.search(r"[.,;:!?\"”’]$", l)                 and all(w[0].isupper() or w.lower() in small or not w[0].isalpha() for w in ws):
            continue
        parts = re.split(r"(?:(?<=^)|(?<=[\s\"“‘(\[—-]))\[?(\d{1,3})\]?(?=[^\d\s,.:;)\]–-])", l)
        if parts[0].strip() and last:
            put(hb, hc, last, parts[0])
        i = 1
        while i < len(parts):
            n = int(parts[i]); t = parts[i + 1] if i + 1 < len(parts) else ""
            if last < n <= last + 3:
                last = n
                put(hb, hc, n, t)
            elif last:
                put(hb, hc, last, str(n) + t)
            i += 2
else:
    # 2011: paragraphs with several verses; chapter headings are not reliable (some come after their
    # chapter's text, and back pages list them), so the verse numbers lead, walked against the guide.
    started = False
    pending = None
    small = {"of", "the", "and", "to", "in", "a", "an", "for", "on", "at", "by", "with", "from", "his", "her", "their", "is", "are", "over", "against", "about", "as", "into", "out", "up"}
    for l in lines:
        if not l:
            continue
        m = re.match(r"^(.+?)\s+(\d{1,3})[a-z]?$", l)  # "Genesis 32a" (footnote letter)
        if m and key(m.group(1)) in BOOK_KEYS:
            if not started and key(m.group(1)) == BOOK_KEYS[0] and m.group(2) == "1":
                started = True
            if started:
                # a heading followed straight away by verse 1 puts the reader back on course
                k = (BOOK_KEYS.index(key(m.group(1))), int(m.group(2)), 1)
                pending = INDEX.get(k) if k not in verses else None
            continue
        if not started:
            continue
        if key(l) in BOOK_KEYS:
            continue  # book title line
        if re.match(r"^[a-z]{1,2} \d{1,3}:\d{1,3}[ ,-]", l):
            continue  # footnotes ("a 50:9 Or charioteers b 50:11 ...")
        ws = l.split()
        # a section heading: short, Title Case, no verse number and no closing punctuation
        if not re.match(r"^\[?\d", l) and len(ws) <= 9 and not re.search(r"[.,;:!?\"”’]$", l)                 and all(w[0].isupper() or w.lower() in small or not w[0].isalpha() for w in ws):
            continue
        parts = re.split(r"(?:(?<=^)|(?<=[\s\"“‘(\[—-]))\[?(\d{1,3})\]?(?=[^\d\s,.:;)\]–-])", l)  # not "9-20"
        if parts[0].strip() and cur is not None:
            put(*FLAT[cur], parts[0])
        i = 1
        while i < len(parts):
            n = int(parts[i]); t = parts[i + 1] if i + 1 < len(parts) else ""
            if pending is not None and n == 1 and FLAT[pending] not in verses:
                pos, pending = pending, None
                cur = pos
                put(*FLAT[cur], t)
                i += 2
                continue
            pending = None
            pos = place(n, chapter_marker=False, text=t)
            if os.environ.get("TRACE") and cur is not None and ((FLAT[cur][0] == 40 and FLAT[cur][1] >= 15) or (FLAT[cur][0] == 41 and FLAT[cur][1] == 1 and FLAT[cur][2] < 8)) and (FLAT[cur][2] >= 44 or FLAT[cur][1] != 15):
                print("TRACE", n, FLAT[cur], "->", FLAT[pos] if pos is not None else None, t[:40])
            if pos is None:
                if cur is not None:
                    put(*FLAT[cur], str(n) + t)
            else:
                cur = pos
                put(*FLAT[cur], t)
            i += 2

# tidy
for k in list(verses):
    t = verses[k]
    if edition == "2011":
        t = strip_footnotes(t)
    t = re.sub(r"\s+", " ", t).strip()
    t = t.replace(" ,", ",").replace(" .", ".")
    verses[k] = t

# compare with the guide's verse layout
missing, extra, total = [], 0, 0
books = []
for b in range(66):
    chs = []
    for c, n in enumerate(COUNTS[b], start=1):
        vs = []
        for v in range(1, n + 1):
            total += 1
            t = verses.get((b, c, v), "")
            if t:
                vs.append({"verse": v, "text": t})
            else:
                missing.append(f"{NAMES[b]} {c}:{v}")
        chs.append({"chapter": c, "verses": vs})
    books.append({"name": NAMES[b], "chapters": chs})
for (b, c, v) in verses:
    if b < 0 or c > len(COUNTS[b]) or v > COUNTS[b][c - 1]:
        extra += 1
json.dump({"translation": "NIV", "books": books}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print(f"{edition}: {total - len(missing)} of {total} verses found, {len(missing)} missing, {extra} outside the usual layout")
print("missing:", ", ".join(missing[:60]), "..." if len(missing) > 60 else "")
