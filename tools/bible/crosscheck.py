"""Cross-check several readings of the same Bible and keep the best text for every verse.

  python -I crosscheck.py OUT.json "Title" A.json B.json C.json [D.json ...]

The first three are the digital (PDF) readings; any further ones are fallbacks (e.g. cleaned scans).
"""
import gzip, json, os, re, sys

out_path, title, *srcs = sys.argv[1:]
G = r"C:\Users\timmy\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\scratch-workspaces\ae64d2fd-7eb8-4ef3-a3b5-7425761d7ae5\3f30490d-f2fa-49f2-9e6d-2ec42582bf2e\scratch-2026-10-15-04c3f6\shine-worship\bibles"
guide = json.load(gzip.open(G + r"\BSB.json.gz", "rt", encoding="utf-8"))
kjv = json.load(gzip.open(G + r"\KJV.json.gz", "rt", encoding="utf-8"))

def load(p):
    d = json.load(open(p, encoding="utf-8"))
    m = {}
    for bi, b in enumerate(d["books"]):
        for c in b["chapters"]:
            for v in c["verses"]:
                t = (v.get("text") or "").strip()
                if t:
                    m[(bi, c["chapter"], v["verse"])] = t
    return m
readings = [load(p) for p in srcs]
DIGITAL = int(os.environ.get("DIGITAL", min(3, len(readings))))

vocab = set()
for bib in (guide, kjv):
    for b in bib["books"]:
        for c in b["chapters"]:
            for v in c["verses"]:
                vocab.update(re.findall(r"[a-z]+", v["text"].lower()))
for r in readings:
    for t in r.values():
        pass

def strip_fn(t):
    # footnote letters from the 2011 PDF: "animals,a and" -> "animals, and"; "feathersa" -> "feathers"
    t = re.sub(r"(?<=[,.;:!?\"”’)\]])[a-z](?=\s|$)", "", t)
    t = re.sub(r"^(?:[a-z] )+(?=[A-Z])", "", t)  # "a For the director of music" -> "For the director..."
    t = re.sub(r"^(?:Psalm\s+)?(?:[a-z]\s+)*(?:Psalm\s+)?(?=[A-Z])", "", t)  # leftover heading word and footnote letters: "Psalm a For ..."
    def fx(m):
        w = m.group(0); core = re.sub(r"[^A-Za-z]", "", w)
        if len(core) >= 3 and core.lower() not in vocab and core[:-1].lower() in vocab and core[-1].islower() and core[-1] != "s":
            i = w.rfind(core[-1]); return w[:i] + w[i + 1:]
        return w
    return re.sub(r"\S+", fx, t)

def tidy(t):
    if os.environ.get("STRIP_FN"):
        t = strip_fn(t)
    t = t.replace("--", "—")
    t = re.sub(r"(LORD|God|Lord) (?='s)", lambda m: m.group(1), t)  # "LORD 's" -> "LORD's"
    t = re.sub(r"\s[a-z] \d{1,3}:\d{1,3}[ ,-].*$", "", t)  # a footnote run-on at the end ("... a 2:18, 19 Or ...")
    t = re.sub(r"(?<=[A-Za-z]) (?='s)", "", t)  # "Pharaoh 's" -> "Pharaoh's"
    t = re.sub(r"[“”]", '"', t)
    t = re.sub(r"[‘’]", "'", t)
    t = re.sub(r"\s+", " ", t).strip()
    t = re.sub(r"\s+([,.;:!?])", r"\1", t)
    return t

def words(t):
    return re.findall(r"[a-z]+", t.lower())

def sim(a, b):
    wa, wb = words(a), words(b)
    if not wa or not wb:
        return 0.0
    sa, sb = set(wa), set(wb)
    return len(sa & sb) / len(sa | sb)

def stems(t):
    return {w[:4] for w in words(t) if len(w) > 3}

def fit(t, gs):
    """Balanced match with the guide verse: its words are found there (precision) and it covers the
    guide's words (recall), so a cut-off fragment no longer beats the whole verse."""
    s = stems(t)
    if not s or not gs:
        return 0.0
    hit = len(s & gs)
    p, r = hit / len(s), hit / len(gs)
    return 0.0 if hit == 0 else 2 * p * r / (p + r)

def repair(t, others):
    """Words the PDF glued together ("morningthe", "IAM", "seedbearing"): if another reading shows
    the same letters split by a dash or a space, use that."""
    joined = " ".join(others)
    def fix(m):
        w = m.group(0)
        mm = re.match(r"^([^A-Za-z]*)([A-Za-z]+)([^A-Za-z]*)$", w)
        if not mm:
            return w
        lead, core, tail = mm.groups()
        if core.lower() in vocab or len(core) < 3:
            return w
        for i in range(1, len(core)):
            a, b = core[:i], core[i:]
            if a.lower() not in vocab or b.lower() not in vocab:
                continue
            # as it appears in another reading: "morning-the", "morning- the", "seed-bearing", "I AM"
            g = re.search(r"\b" + re.escape(a) + r"(\s*[-—–]\s*|\s+)" + re.escape(b) + r"\b", joined)
            if g:
                sep = g.group(1)
                sep = "—" if sep.strip() in ("-", "—", "–") and a.lower() not in ("seed",) and b.lower() in ("the", "a", "an", "and", "that", "even", "for", "but", "not", "he", "she", "they", "we", "you", "it", "this", "all") else ("-" if sep.strip() else " ")
                return lead + a + sep + b + tail
        return w
    t = re.sub(r"\S+", fix, t)
    return re.sub(r"\bIAM\b", "I AM", t)

TITLE_SENT = [re.compile(p) for p in (
    r"^Psalm\b", r"^[a-z][,.]?$",
    r"^For the director of music\b.*", r"^According to\b.*", r"^With stringed instruments\b.*", r"^To the tune of\b.*",
    r"^(?:A|An) (?:psalm|song|prayer|maskil|miktam|shiggaion|petition|song of ascents|wedding song)\b.*",
    r"^Of (?:David|Solomon|Asaph|the Sons of Korah|Moses|Heman|Ethan)\b.*", r"^For (?:teaching|the Sabbath day|the dedication)\b.*",
    r"^When (?:he|David|the prophet|Doeg|the Ziphites|Saul|Nathan)\b.*", r"^(?:Book )?(?:I|II|III|IV|V)$",
)]
def _is_title(sent):
    sent = sent.strip().strip('"').strip()
    return bool(sent) and any(p.match(sent) for p in TITLE_SENT)
def _sentences(t):
    return [x for x in re.split(r'(?<=[.!?])"?\s+|\s+(?=Psalm\b)', t) if x.strip()]
def strip_title(t, gs):
    """Psalm titles ("For the director of music. A psalm of David.") are not part of verse 1."""
    t = re.sub(r"^Psalm\s+(?:[a-z][,.]?\s+)?(?=[A-Z])", "", t)
    parts = _sentences(t)
    i = 0
    while i < len(parts) - 1 and _is_title(parts[i]):
        i += 1
    t = " ".join(parts[i:]) if i else t
    return re.sub(r"^Psalm\s+(?:[a-z][,.]?\s+)?(?=[A-Z])", "", t)
def strip_title_tail(t):
    """The next psalm's title stuck to the end of a psalm ("... from all their sins. A song of ascents.")."""
    parts = _sentences(t)
    j = len(parts)
    while j > 1 and _is_title(parts[j - 1]):
        j -= 1
    return " ".join(parts[:j]) if j < len(parts) else t

# Verses the NIV itself leaves out of the main text (they appear only in footnotes)
NIV_OMITS = {("Matthew", 17, 21), ("Matthew", 18, 11), ("Matthew", 23, 14), ("Mark", 7, 16), ("Mark", 9, 44), ("Mark", 9, 46),
             ("Mark", 11, 26), ("Mark", 15, 28), ("Luke", 17, 36), ("Luke", 23, 17), ("John", 5, 4), ("Acts", 8, 37),
             ("Acts", 15, 34), ("Acts", 24, 7), ("Acts", 28, 29), ("Romans", 16, 24)}

LORD_RE = re.compile(r"\bL(?:ORD|ord|oRD|oRd)\b")
def fix_lord(t, guide_texts, ot):
    """LORD (God's name, small capitals in print) versus Lord. The guide Bibles mark the same words."""
    if not LORD_RE.search(t):
        return t
    if not ot:
        return LORD_RE.sub("Lord", t)
    found = LORD_RE.findall(t)
    mapped = None
    # the BSB marks LORD/GOD reliably; the KJV text here writes "Lord God" plainly, so it only counts
    # when it has a LORD in it
    for g in guide_texts:
        forms = re.findall(r"\b(LORD|Lord|GOD)\b", g)
        if g is not guide_texts[0] and "LORD" not in forms:
            continue
        forms = ["LORD" if f in ("LORD", "GOD") else "Lord" for f in forms]
        if len(forms) == len(found):
            mapped = forms
            break
    g = " ".join(guide_texts[:1])
    has_big, has_small = bool(re.search(r"\b(LORD|GOD)\b", g)), bool(re.search(r"\bLord\b", g))
    i = -1
    def pick(m):
        nonlocal i
        i += 1
        if m.group(0) == "LORD":
            return "LORD"  # already in capitals in the source
        if "Sovereign" in t[max(0, m.start() - 11):m.start()]:
            return "LORD"  # NIV: "Sovereign LORD"
        if mapped:
            return mapped[i]
        if has_big and not has_small:
            return "LORD"
        return "Lord"
    return LORD_RE.sub(pick, t)

stats = {"confirmed": 0, "best guess": 0, "completed": 0, "fallback": 0, "left out": 0}
check = []
books = []
for bi, (bg, bk) in enumerate(zip(guide["books"], kjv["books"])):
    chs = []
    for cg, ck in zip(bg["chapters"], bk["chapters"]):
        kv = {v["verse"]: v["text"] for v in ck["verses"]}
        vs = []
        for v in cg["verses"]:
            key = (bi, cg["chapter"], v["verse"])
            gs = stems(v["text"] + " " + kv.get(v["verse"], ""))
            if (bg["name"], cg["chapter"], v["verse"]) in NIV_OMITS:
                stats["left out"] += 1  # the NIV prints only a footnote for these
                continue
            cands = [(i, tidy(r[key])) for i, r in enumerate(readings) if key in r]
            dig = [(i, t) for i, t in cands if i < DIGITAL]
            chosen, how = None, None
            # readings that agree confirm each other; the version most others agree with wins
            # (allowing one word's difference, so a stray "Psalm" doesn't break agreement)
            def agree(x, y):
                wx, wy = set(words(x)), set(words(y))
                return sim(x, y) >= 0.85 or (len(wx ^ wy) <= 1 and len(wx | wy) >= 3)
            support = [(sum(agree(t, u) for j, u in dig if j != i), i, t) for i, t in dig]
            best_support = max((sp for sp, _, _ in support), default=0)
            if best_support >= 1:
                top = [(i, t) for sp, i, t in support if sp == best_support]
                chosen, how = min(top)[1], "confirmed"
            elif dig:
                # the digital reading that fits the guide best (ties: earlier source)
                ranked = sorted(dig, key=lambda it: (-round(fit(it[1], gs), 2), it[0]))
                chosen, how = ranked[0][1], "best guess"
                # a fuller reading (all of these words and more) that fits about as well is the whole verse
                cw = set(words(chosen))
                glen = len(words(v["text"]))
                for i, t in dig:
                    if i >= int(os.environ.get("FULL_READERS", "2")):
                        continue  # only the line-by-line PDF readers keep whole verses; the cleaner can absorb junk
                    tw = words(t)
                    if cw and len(cw & set(tw)) >= 0.9 * len(cw) and len(tw) > len(words(chosen)) and len(tw) <= 1.8 * glen + 4 and fit(t, gs) >= fit(chosen, gs) - 0.15:
                        chosen = t
                # a fallback that fits much better wins (the PDF reader put the wrong text here)
                for i, t in cands:
                    if i >= DIGITAL and fit(t, gs) > fit(chosen, gs) + 0.35:
                        chosen, how = t, "fallback"
            if not chosen and (bg["name"], cg["chapter"], v["verse"]) not in NIV_OMITS:
                # no digital reading: use a fallback that fits well (e.g. 1 Thessalonians 5:16)
                fb = [(i, t) for i, t in cands if i >= DIGITAL and fit(t, gs) >= 0.5]
                if fb:
                    chosen, how = fb[0][1], "fallback"
            if not chosen:
                # the NIV leaves this verse out (e.g. Matthew 17:21)
                stats["left out"] += 1
                continue
            chosen = repair(chosen, [t for _, t in cands if t != chosen])
            if bg["name"] == "Psalms" and v["verse"] == 1:
                chosen = strip_title(chosen, gs)
            if bg["name"] == "Psalms" and v["verse"] == len(cg["verses"]):
                chosen = strip_title_tail(chosen)
            if v["verse"] == len(cg["verses"]) and cg is bg["chapters"][-1] and bi + 1 < 66:
                # the next book's name stuck to the end ("... spice-laden mountains. Song of")
                nxt = guide["books"][bi + 1]["name"].split()
                for k in range(len(nxt), 0, -1):
                    frag = " ".join(nxt[:k])
                    if chosen.endswith(" " + frag):
                        chosen = chosen[: -len(frag) - 1].rstrip()
                        break
                chosen = re.sub(r"\s+(?:Song of|Isaiah|Lamentations|Psalm|Proverbs)$", "", chosen)
            if os.environ.get("KEEP_LORD"):
                chosen = LORD_RE.sub("Lord", chosen) if bi >= 39 else chosen  # the source marks LORD itself
            else:
                chosen = fix_lord(chosen, [v["text"], kv.get(v["verse"], "")], bi < 39)
            stats[how] += 1
            if how != "confirmed":
                check.append(f"{bg['name']} {cg['chapter']}:{v['verse']} [{how}, fit {fit(chosen, gs):.2f}] {chosen}")
            vs.append({"verse": v["verse"], "text": chosen})
        chs.append({"chapter": cg["chapter"], "verses": vs})
    books.append({"name": bg["name"], "chapters": chs})

# hand fixes taken from the PDF text (OVERRIDES=path.json)
import os
ov = json.load(open(os.environ["OVERRIDES"], encoding="utf-8")) if os.environ.get("OVERRIDES") else {}
applied = 0
for b in books:
    for c in b["chapters"]:
        have = {v["verse"]: v for v in c["verses"]}
        for k, text in ov.items():
            name, cv = k.rsplit(" ", 1)
            ch, vn = map(int, cv.split(":"))
            if name != b["name"] or ch != c["chapter"]:
                continue
            if vn in have:
                have[vn]["text"] = tidy(text)
            else:
                c["verses"].append({"verse": vn, "text": tidy(text)})  # a verse no reading found
                stats["left out"] -= 1
                stats["best guess"] += 1
            applied += 1
        c["verses"].sort(key=lambda v: v["verse"])
print("hand fixes applied:", applied)
json.dump({"translation": title, "books": books}, open(out_path, "w", encoding="utf-8"), ensure_ascii=False)
open(out_path + ".check.txt", "w", encoding="utf-8").write("\n".join(check))
total = sum(stats.values())
for k, n in stats.items():
    print(f"{k:12} {n:6}  ({100 * n / total:.1f}%)")
