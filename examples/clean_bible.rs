//! Rebuilds a Bible from a messy scanned/OCR text file by lining it up, word by word, with a
//! clean reference Bible of the same verse layout (KJV or BSB). The reference only decides where
//! verses start and end and what is junk; the words kept are the scanned translation's own.
//!
//! cargo run --release --example clean_bible -- <input.txt> <KJV|BSB> <out.json> <report.txt> "<Translation name>"

use std::{collections::HashMap, fs, io::Read};

use regex::Regex;
use serde_json::{json, Value};

// ---------------- reference ----------------
struct RefVerse {
    book: usize,
    chapter: u32,
    verse: u32,
    start: usize, // first token index in the reference stream
    end: usize,
}

struct Interner {
    map: HashMap<String, u32>,
    words: Vec<String>,
}
impl Interner {
    fn id(&mut self, w: &str) -> u32 {
        if let Some(&i) = self.map.get(w) {
            return i;
        }
        let i = self.words.len() as u32;
        self.words.push(w.to_string());
        self.map.insert(w.to_string(), i);
        i
    }
}

fn norm(w: &str) -> String {
    w.chars().filter_map(|c| {
        let c = match c { 'е' => 'e', 'о' => 'o', 'а' => 'a', 'р' => 'p', 'с' => 'c', 'у' => 'y', 'х' => 'x', 'һ' => 'h', 'і' => 'i', 'ј' => 'j', 'ѕ' => 's', 'ԁ' => 'd', 'ћ' => 'h', 'Т' => 'T', 'Е' => 'E', 'О' => 'O', 'А' => 'A', 'Н' => 'H', 'В' => 'B', 'М' => 'M', 'К' => 'K', 'Р' => 'P', 'С' => 'C', _ => c };
        if c.is_ascii_alphabetic() { Some(c.to_ascii_lowercase()) } else { None }
    }).collect()
}

fn load_ref(name: &str) -> Value {
    let path = format!("bibles/{name}.json.gz");
    let mut s = String::new();
    flate2::read::GzDecoder::new(fs::File::open(path).unwrap()).read_to_string(&mut s).unwrap();
    serde_json::from_str(&s).unwrap()
}

// ---------------- scanned input ----------------
struct Tok {
    raw: String,
    id: u32,          // normalized word id (u32::MAX for markers / non-words)
    marker: Option<u32>,
    heading: bool,    // part of a probable section heading line
    line: usize,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (input, refname, out_path, report_path, title) = (&args[1], &args[2], &args[3], &args[4], &args[5]);
    let mut it = Interner { map: HashMap::new(), words: vec![] };

    // reference stream
    let rj = load_ref(refname);
    let mut ref_ids: Vec<u32> = vec![];
    let mut ref_raw: Vec<String> = vec![];
    let mut verses: Vec<RefVerse> = vec![];
    let mut book_names: Vec<String> = vec![];
    for (bi, b) in rj["books"].as_array().unwrap().iter().enumerate() {
        book_names.push(b["name"].as_str().unwrap().to_string());
        for c in b["chapters"].as_array().unwrap() {
            for v in c["verses"].as_array().unwrap() {
                let start = ref_ids.len();
                for w in v["text"].as_str().unwrap().split_whitespace().flat_map(|w| w.split(['—', '–', '-'])) {
                    let n = norm(w);
                    if n.is_empty() { continue; }
                    ref_ids.push(it.id(&n));
                    ref_raw.push(w.trim_matches(|c: char| !c.is_alphanumeric()).to_string());
                }
                verses.push(RefVerse { book: bi, chapter: c["chapter"].as_u64().unwrap() as u32, verse: v["verse"].as_u64().unwrap() as u32, start, end: ref_ids.len() });
            }
        }
    }
    // vocabulary from both bundled Bibles, for spelling repairs
    let mut vocab: std::collections::HashSet<u32> = ref_ids.iter().copied().collect();
    for other in ["KJV", "BSB"] {
        if other == refname { continue; }
        let o = load_ref(other);
        for b in o["books"].as_array().unwrap() { for c in b["chapters"].as_array().unwrap() { for v in c["verses"].as_array().unwrap() {
            for w in v["text"].as_str().unwrap().split_whitespace().flat_map(|w| w.split(['—', '–', '-'])) { let n = norm(w); if !n.is_empty() { vocab.insert(it.id(&n)); } }
        } } }
    }
    let book_norms: std::collections::HashSet<String> = book_names.iter().map(|b| norm(b)).collect();

    // ---- read and tidy the scanned lines ----
    let bytes = fs::read(input).unwrap();
    let text = String::from_utf8_lossy(&bytes).replace('\u{00ad}', "");
    let refs_re = Regex::new(r"\d+:\d+").unwrap();
    let junk_line = Regex::new(r"(?i)(https?://|www\.|copyright|all rights reserved|ePub|newsletter|isbn)").unwrap();
    let mut lines: Vec<String> = vec![];
    for l in text.lines() {
        let t = l.trim();
        if t.is_empty() { continue; }
        if junk_line.is_match(t) { continue; }
        // footnote / cross-reference lines: "21:16 [2 Sam. 20:14]", "3 ° Ps. 33:6, 9"
        let nrefs = refs_re.find_iter(t).count();
        if nrefs >= 2 || (nrefs >= 1 && (t.len() < 60 || refs_re.find(t).map(|m| m.start() < 6).unwrap_or(false))) { continue; }
        lines.push(t.to_string());
    }
    // join words broken across lines ("fa-" + "ther") when the joined word is a real word
    let mut i = 0;
    while i + 1 < lines.len() {
        if lines[i].ends_with('-') && !lines[i].ends_with("--") {
            let last = lines[i].split_whitespace().last().unwrap_or("").trim_end_matches('-').to_string();
            let first = lines[i + 1].split_whitespace().next().unwrap_or("").to_string();
            let joined = norm(&format!("{last}{first}"));
            if first.chars().next().map(|c| c.is_lowercase()).unwrap_or(false) && it.map.get(&joined).map(|id| vocab.contains(id)).unwrap_or(false) {
                let head = lines[i].trim_end_matches('-').to_string();
                let rest = lines[i + 1].splitn(2, char::is_whitespace).nth(1).unwrap_or("").to_string();
                lines[i] = format!("{head}{first}");
                lines[i + 1] = rest;
            }
        }
        i += 1;
    }
    let small = ["of", "the", "and", "to", "in", "a", "an", "for", "on", "at", "by", "with", "from", "his", "her", "their", "is", "are"];
    // verse/chapter numbers, also with scan debris after them ("25/", "7.")
    let lead_num = Regex::new(r"^[^\w“‘\x22(\[]*([0-9]{1,3})[/.:,|]?([A-Za-z“‘\x22].*)?$").unwrap();
    let mut toks: Vec<Tok> = vec![];
    let mut prev_end_punct = true;
    for (li, l) in lines.iter().enumerate() {
        let words: Vec<&str> = l.split_whitespace().collect();
        if words.is_empty() { continue; }
        // a short Title Case line between sentences is probably a section heading
        let caps = words.iter().filter(|w| w.chars().next().map(|c| c.is_uppercase()).unwrap_or(false)).count();
        let smalls = words.iter().filter(|w| small.contains(&w.to_lowercase().as_str())).count();
        let heading = words.len() <= 8 && prev_end_punct && caps + smalls == words.len() && caps >= 1
            && !l.ends_with(['.', ',', ';', ':', '?', '!', '”', '"', '’'])
            && !words.iter().all(|w| w.chars().all(|c| c.is_ascii_digit()));
        prev_end_punct = l.ends_with(['.', '?', '!', '”', '"', '’', ':', ';']);
        for w in words {
            // all-caps running heads like "GENESIS" and book titles on their own line
            let n = norm(w);
            if (w.len() > 2 && w.chars().all(|c| c.is_uppercase() || !c.is_alphabetic()) && book_norms.contains(&n)) { continue; }
            if let Some(c) = lead_num.captures(w) {
                let num: u32 = c[1].parse().unwrap();
                toks.push(Tok { raw: String::new(), id: u32::MAX, marker: Some(num), heading, line: li });
                if let Some(rest) = c.get(2) {
                    let rest = rest.as_str();
                    toks.push(Tok { raw: rest.to_string(), id: it.id(&norm(rest)), marker: None, heading, line: li });
                }
                continue;
            }
            if w == "|" { toks.push(Tok { raw: "I".into(), id: it.id("i"), marker: None, heading, line: li }); continue; }
            if n.is_empty() {
                // stray symbols from garbled verse numbers; keep real punctuation-only tokens like "—"
                if w.chars().any(|c| matches!(c, '—' | '–')) { toks.push(Tok { raw: w.to_string(), id: u32::MAX, marker: None, heading, line: li }); }
                continue;
            }
            // "morning-the": match the parts separately, but print them joined again (\u{1} = no space)
            let parts: Vec<&str> = w.split_inclusive(['—', '–', '-']).collect();
            if parts.len() > 1 && parts.iter().filter(|p| !norm(p).is_empty()).count() > 1 {
                for (pi, p) in parts.iter().enumerate() {
                    let pn = norm(p);
                    let raw = if pi + 1 < parts.len() { format!("{p}\u{1}") } else { p.to_string() };
                    toks.push(Tok { raw, id: if pn.is_empty() { u32::MAX } else { it.id(&pn) }, marker: None, heading, line: li });
                }
                continue;
            }
            toks.push(Tok { raw: w.to_string(), id: it.id(&n), marker: None, heading, line: li });
        }
    }
    // book names on their own (NIV puts "Genesis" before chapter 1)
    for i in 0..toks.len() {
        let n = &it.words.get(toks[i].id as usize).cloned().unwrap_or_default();
        if toks[i].heading && book_norms.contains(n) { toks[i].heading = true; }
    }

    // word positions (skip markers) used for matching
    let opos: Vec<usize> = (0..toks.len()).filter(|&i| toks[i].id != u32::MAX).collect();
    let oids: Vec<u32> = opos.iter().map(|&i| toks[i].id).collect();
    let no = oids.len();
    eprintln!("reference {} words / scanned {} words", ref_ids.len(), no);
    let mut verse_of: Vec<usize> = vec![0; ref_ids.len()];
    for (vi, v) in verses.iter().enumerate() { for r in v.start..v.end { verse_of[r] = vi; } }
    let mut vidx: HashMap<(usize, u32, u32), usize> = HashMap::new();
    for (vi, v) in verses.iter().enumerate() { vidx.insert((v.book, v.chapter, v.verse), vi); }

    // ---- 1. anchors: word sequences that appear once in each text ----
    // The scan sometimes reads whole blocks in the wrong order (two-column pages), so anchors are
    // allowed out of order as long as they stay near the overall trend.
    let mut cand: Vec<(usize, usize, usize)> = vec![]; // (scanned pos, ref pos, k)
    for k in [6usize, 4] { for (o, r) in unique_pairs(&oids, &ref_ids, k) { cand.push((o, r, k)); } }
    cand.sort();
    let chain = lis(&cand.iter().map(|&(o, r, _)| (o, r)).collect::<Vec<_>>());
    eprintln!("anchor candidates {}, in-order chain {}", cand.len(), chain.len());
    let trend = |o: usize| -> f64 {
        let p = chain.partition_point(|&(co, _)| co < o);
        if chain.is_empty() { return 0.0; }
        if p == 0 { return chain[0].1 as f64; }
        if p >= chain.len() { return chain[chain.len() - 1].1 as f64; }
        let (o0, r0) = chain[p - 1];
        let (o1, r1) = chain[p];
        r0 as f64 + (o - o0) as f64 * (r1 as f64 - r0 as f64) / ((o1 - o0).max(1) as f64)
    };
    let mut r_of: Vec<Option<usize>> = vec![None; no]; // scanned word -> matched reference word
    for &(o, r, k) in &cand {
        if (r as f64 - trend(o)).abs() > 3000.0 { continue; }
        for j in 0..k { if o + j < no && r_of[o + j].is_none() { r_of[o + j] = Some(r + j); } }
    }
    // ---- 2. word-by-word matching between anchors that belong to the same block ----
    let anchored: Vec<usize> = (0..no).filter(|&o| r_of[o].is_some()).collect();
    for w in anchored.windows(2) {
        let (a, b) = (w[0], w[1]);
        let (ra, rb) = (r_of[a].unwrap(), r_of[b].unwrap());
        if b > a + 1 && rb > ra + 1 && (b - a) < 400 && (rb - ra) < 400 && (rb - ra) <= 3 * (b - a) + 40 {
            let mut got = vec![];
            dp_align(&oids[a + 1..b], &ref_ids[ra + 1..rb], a + 1, ra + 1, &it, &mut got);
            for (o, r) in got { r_of[o] = Some(r); }
        }
    }
    // ---- 2b. unmatched stretches: phrases that are unique nearby (not in the whole Bible) ----
    {
        let key = |s: &[u32]| s.iter().fold(1469598103934665603u64, |h, &x| (h ^ x as u64).wrapping_mul(1099511628211));
        let mut o = 0;
        let mut added = 0;
        while o < no {
            if r_of[o].is_some() { o += 1; continue; }
            let s = o;
            while o < no && r_of[o].is_none() { o += 1; }
            let e = o;
            if e - s < 4 { continue; }
            let centre = trend((s + e) / 2) as usize;
            let (w0, w1) = (centre.saturating_sub(2500), (centre + 2500).min(ref_ids.len()));
            for k in [4usize, 3] {
                let mut rc: HashMap<u64, (u32, usize)> = HashMap::new();
                for i in w0..w1.saturating_sub(k - 1) { let en = rc.entry(key(&ref_ids[i..i + k])).or_insert((0, i)); en.0 += 1; }
                let mut oc: HashMap<u64, (u32, usize)> = HashMap::new();
                for i in s..e.saturating_sub(k - 1) { if (i..i + k).all(|j| r_of[j].is_none()) { let en = oc.entry(key(&oids[i..i + k])).or_insert((0, i)); en.0 += 1; } }
                let mut c: Vec<(usize, usize)> = oc.iter().filter_map(|(h, &(n, oi))| if n == 1 { rc.get(h).filter(|&&(m, _)| m == 1).map(|&(_, ri)| (oi, ri)) } else { None }).collect();
                c.sort();
                for (oi, ri) in lis(&c) { for j in 0..k { if r_of[oi + j].is_none() { r_of[oi + j] = Some(ri + j); added += 1; } } }
            }
        }
        eprintln!("local phrase matches: {added}");
        // fill in between the new matches word by word
        let anchored: Vec<usize> = (0..no).filter(|&o| r_of[o].is_some()).collect();
        for w in anchored.windows(2) {
            let (a, b) = (w[0], w[1]);
            let (ra, rb) = (r_of[a].unwrap(), r_of[b].unwrap());
            if b > a + 1 && rb > ra + 1 && (b - a) < 200 && (rb - ra) < 200 && (rb - ra) <= 3 * (b - a) + 30 && (a + 1..b).any(|q| r_of[q].is_none()) {
                let mut got = vec![];
                dp_align(&oids[a + 1..b], &ref_ids[ra + 1..rb], a + 1, ra + 1, &it, &mut got);
                for (q, r) in got { if r_of[q].is_none() { r_of[q] = Some(r); } }
            }
        }
    }
    let matched_n = r_of.iter().filter(|x| x.is_some()).count();
    eprintln!("matched words: {matched_n} ({:.1}%)", 100.0 * matched_n as f64 / ref_ids.len() as f64);

    // ---- 3. every scanned word gets a verse ----
    // between two matched words of the same block: by position; across a block break: carry on the previous block
    let mut vof: Vec<Option<usize>> = vec![None; no];
    let mut exact = vec![false; no];
    let mut prev: Option<usize> = None;
    let mut next_m: Vec<Option<usize>> = vec![None; no + 1];
    { let mut cur = None; for o in (0..no).rev() { if r_of[o].is_some() { cur = Some(o); } next_m[o] = cur; } }
    let mut junk = vec![false; no];
    for o in 0..no {
        if let Some(r) = r_of[o] { vof[o] = Some(verse_of[r]); exact[o] = true; prev = Some(o); continue; }
        let Some(p) = prev else { continue };
        let rp = r_of[p].unwrap();
        let est = match next_m[o] {
            Some(n) => {
                let rn = r_of[n].unwrap();
                if rn > rp && rn - rp <= 3 * (n - p) + 40 {
                    let gap_o = n - p - 1;
                    let gap_r = rn - rp - 1;
                    // far more scanned words than the reference needs: notes, headings, page furniture
                    if (gap_r == 0 && gap_o >= 6) || (gap_o >= 10 && gap_o as f64 >= 2.5 * gap_r as f64 + 10.0) { junk[o] = true; }
                    rp + ((o - p) * (rn - rp)) / (n - p)
                } else if o - p <= n - o { rp + (o - p).min(40) } else { rn.saturating_sub((n - o).min(40)) }
            }
            None => rp,
        };
        // past the end of a block, words more than a short way from any match are not trusted
        if o - p > 80 && next_m[o].map(|n| n - o > 80).unwrap_or(true) { junk[o] = true; }
        vof[o] = Some(verse_of[est.min(ref_ids.len() - 1)]);
    }
    for o in 0..no {
        if toks[opos[o]].raw == "PSALM" { junk[o] = true; continue; }
        if exact[o] { continue; }
        let raw = &toks[opos[o]].raw;
        let w = &it.words[oids[o] as usize];
        // headings, book names, "PSALM", ordinal leftovers like "st"/"rd" from "1st John"
        if toks[opos[o]].heading || book_norms.contains(w) || ["st", "nd", "rd", "th", "chapter", "book"].contains(&w.as_str()) || raw == "PSALM"
            || (raw.len() > 3 && raw.chars().all(|c| c.is_uppercase() || !c.is_alphabetic()) && w != "lord") { junk[o] = true; }
    }
    // nothing before the first verse of the Bible (contents pages, introductions)
    if let Some(first) = (0..no).find(|&o| exact[o] && r_of[o].map(|r| r < 40).unwrap_or(false)) { for o in 0..first { junk[o] = true; } }

    // ---- 4. surviving verse numbers set exact boundaries ----
    let mut tok2o: Vec<usize> = vec![0; toks.len() + 1];
    { let mut c = 0; for t in 0..toks.len() { tok2o[t] = c; if toks[t].id != u32::MAX { c += 1; } } tok2o[toks.len()] = c; }
    // Text between two verse numbers is one piece. Where the number makes sense for that spot,
    // it decides the verse (word matching can land on the wrong copy of a repeated phrase).
    let mut snapped = 0;
    let mut pieces: Vec<(u32, usize, usize)> = vec![]; // (verse number, first word, end word)
    {
        let mut cur: Option<(u32, usize)> = None;
        for t in 0..toks.len() {
            if let Some(n) = toks[t].marker {
                if let Some((m, s)) = cur { pieces.push((m, s, tok2o[t])); }
                cur = Some((n, tok2o[t]));
            }
        }
        if let Some((m, s)) = cur { pieces.push((m, s, no)); }
    }
    for &(n, s, e) in &pieces {
        if e <= s { continue; }
        // which verse do the matched words here mostly point at?
        let mut votes: HashMap<usize, usize> = HashMap::new();
        for o in s..e { if exact[o] { *votes.entry(vof[o].unwrap()).or_insert(0) += 1; } }
        let v0 = match votes.iter().max_by_key(|(&v, &c)| (c, std::cmp::Reverse(v))) { Some((&v, _)) => v, None => match vof[s] { Some(v) => v, None => continue } };
        let (b, c) = (verses[v0].book, verses[v0].chapter);
        let mut cands: Vec<usize> = [c, c + 1, c.saturating_sub(1)].iter().filter_map(|&ch| vidx.get(&(b, ch, n)).copied()).collect();
        // a bare chapter number before the first verse of a chapter
        for ch in [c, c + 1] { if n == ch { if let Some(&vi) = vidx.get(&(b, ch, 1)) { cands.push(vi); } } }
        let Some(vi) = cands.into_iter().filter(|&vi| (vi as i64 - v0 as i64).abs() <= 3).min_by_key(|&vi| (vi as i64 - v0 as i64).abs()) else { continue };
        snapped += 1;
        // the piece can also hold following verses whose numbers were lost: once the matched words
        // clearly move on to a later verse, follow them (never going backwards, at most 4 verses on)
        let aln: Vec<Option<usize>> = vof[s..e].to_vec(); // what the word matching said, before this piece is decided
        let al = |x: usize| aln[x - s];
        let mut cur = vi;
        let mut foreign_until = 0usize;
        for o in s..e {
            if o < foreign_until { continue; }
            // words right after the verse number belong to it, even if the phrase also opens another verse
            if exact[o] && o >= s + 3 {
                let a = al(o).unwrap();
                // a fragment the scan moved here from further away: let it go back to its own verse
                if a + 3 <= vi || a > vi + 4 {
                    let run: Vec<usize> = (o..e).filter(|&x| exact[x]).take(6).collect();
                    if run.len() >= 6 && run.iter().all(|&x| al(x).map(|v| (v as i64 - a as i64).abs() <= 1).unwrap_or(false)) {
                        let mut q = o;
                        while q < e && !(exact[q] && al(q).map(|v| (v as i64 - a as i64).abs() > 1).unwrap_or(true)) { q += 1; }
                        // the unmatched words inside the fragment follow it
                        for x in o..q { vof[x] = if exact[x] { al(x) } else { Some(a) }; }
                        // and so do the few words just before it that also belong there ("And God said, 'Let the water")
                        // (same scanned line, and not matched to this piece's own verse)
                        let line = toks[opos[o]].line;
                        let mut b = o;
                        while b > s + 3 && o - b < 12 && toks[opos[b - 1]].line == line && !(exact[b - 1] && al(b - 1) == Some(vi)) { b -= 1; }
                        for x in b..o { vof[x] = Some(a); }
                        foreign_until = q;
                        continue;
                    }
                }
            }
            if exact[o] {
                let a = al(o).unwrap();
                if a > cur && a <= vi + 4 {
                    let ahead: Vec<usize> = (o..e).filter(|&x| exact[x]).take(3).collect();
                    if ahead.len() >= 2 && ahead.iter().all(|&x| al(x).map(|v| v >= a).unwrap_or(false)) { cur = a; }
                }
            }
            vof[o] = Some(cur);
        }
    }
    eprintln!("verse numbers used: {snapped}");

    // ---- 5. build the verse texts (lines in reading order of the verse) ----
    let lord = Regex::new(r"^L[oO0][rRnN][dDpPb]$").unwrap();
    let mut per_verse: Vec<Vec<usize>> = vec![vec![]; verses.len()];
    for o in 0..no { if !junk[o] { if let Some(v) = vof[o] { per_verse[v].push(o); } } }

    // ---- 4b. repair pass: move whole scanned lines to a weak verse nearby when they clearly belong there ----
    // Compare by word stem (first 4 letters: rich/richer, wealth/wealthy) against both guide Bibles,
    // since the scanned translation words things its own way.
    let stem = |w: u32| -> String { it.words[w as usize].chars().take(4).collect() };
    let second: Vec<Vec<String>> = {
        let other = if refname == "KJV" { "BSB" } else { "KJV" };
        let o = load_ref(other);
        let mut out = vec![];
        for b in o["books"].as_array().unwrap() { for c in b["chapters"].as_array().unwrap() { for v in c["verses"].as_array().unwrap() {
            out.push(v["text"].as_str().unwrap().split_whitespace().map(norm).filter(|n| n.len() > 3).map(|n| n.chars().take(4).collect()).collect());
        } } }
        out
    };
    let long_words = |vi: usize| -> std::collections::HashSet<String> {
        let mut s: std::collections::HashSet<String> = ref_ids[verses[vi].start..verses[vi].end].iter().copied().filter(|&w| it.words[w as usize].len() > 3).map(stem).collect();
        if second.len() == verses.len() { s.extend(second[vi].iter().cloned()); }
        s
    };
    let overlap = |ws: &[usize], set: &std::collections::HashSet<String>| -> f64 {
        let lw: Vec<String> = ws.iter().map(|&o| oids[o]).filter(|&w| it.words[w as usize].len() > 3).map(stem).collect();
        if lw.is_empty() { 0.0 } else { lw.iter().filter(|w| set.contains(*w)).count() as f64 / lw.len() as f64 }
    };
    let cover = |ws: &[usize], set: &std::collections::HashSet<String>| -> f64 {
        if set.is_empty() { return 1.0; }
        let have: std::collections::HashSet<String> = ws.iter().map(|&o| oids[o]).filter(|&w| it.words[w as usize].len() > 3).map(stem).collect();
        set.iter().filter(|w| have.contains(*w)).count() as f64 / set.len() as f64
    };
    let mut moved_lines = 0;
    for _round in 0..3 {
        for vi in 0..verses.len() {
            let target = long_words(vi);
            if target.len() < 2 || cover(&per_verse[vi], &target) >= 0.7 { continue; }
            // candidate lines: pieces of verses up to 6 away, and nearby dropped text
            let lo = vi.saturating_sub(6);
            let hi = (vi + 6).min(verses.len() - 1);
            let mut take: Vec<(usize, Vec<usize>)> = vec![];
            for nv in lo..=hi {
                if nv == vi || verses[nv].book != verses[vi].book { continue; }
                let mut groups: Vec<Vec<usize>> = vec![];
                for &o in &per_verse[nv] {
                    let l = toks[opos[o]].line;
                    if groups.last().map(|g: &Vec<usize>| toks[opos[*g.last().unwrap()]].line == l && o - g.last().unwrap() < 30).unwrap_or(false) { groups.last_mut().unwrap().push(o); } else { groups.push(vec![o]); }
                }
                let own = long_words(nv);
                for g in groups {
                    // one-word lines only when the word is long and clearly this verse's ("wealthy.")
                    if g.len() < 2 && (g.len() == 0 || it.words[oids[g[0]] as usize].len() < 5) { continue; }
                    let to_me = overlap(&g, &target);
                    let to_them = overlap(&g, &own);
                    if std::env::var("DBG2").ok().as_deref() == Some(&format!("{}:{}:{}", verses[vi].book, verses[vi].chapter, verses[vi].verse)) {
                        eprintln!("DBG2 from {}:{} me={to_me:.2} them={to_them:.2} cover={:.2} | {}", verses[nv].chapter, verses[nv].verse, cover(&per_verse[vi], &target), g.iter().map(|&o| toks[opos[o]].raw.as_str()).collect::<Vec<_>>().join(" "));
                    }
                    // must clearly be this verse's words and clearly not the current verse's
                    if to_me >= 0.5 && to_me - to_them >= 0.3 { take.push((nv, g)); }
                }
            }
            // every line that clearly belongs here comes over
            for (nv, g) in take {
                per_verse[nv].retain(|o| !g.contains(o));
                per_verse[vi].extend(g);
                moved_lines += 1;
            }
            per_verse[vi].sort();
        }
    }
    eprintln!("lines moved to the right verse: {moved_lines}");
    // A lone word or two cut off from its verse ("up,") goes back to the end of the verse before,
    // when that verse stops mid-sentence ("...so the Son of Man must be lifted").
    let mut tail_moved = 0;
    for vi in 1..verses.len() {
        if verses[vi - 1].book != verses[vi].book || per_verse[vi].len() < 3 { continue; }
        let target = long_words(vi);
        let ws = per_verse[vi].clone();
        let mut frags: Vec<Vec<usize>> = vec![];
        for &o in &ws { if frags.last().map(|f: &Vec<usize>| o - f.last().unwrap() <= 30).unwrap_or(false) { frags.last_mut().unwrap().push(o); } else { frags.push(vec![o]); } }
        if frags.len() < 2 { continue; }
        for f in frags {
            if f.len() > 2 || overlap(&f, &target) > 0.0 { continue; }
            let prev_end = per_verse[vi - 1].last().map(|&o| toks[opos[o]].raw.clone()).unwrap_or_default();
            if prev_end.is_empty() || prev_end.ends_with(['.', '?', '!', '"', '”', '’', '\'', ';', ':', ',']) { continue; }
            per_verse[vi].retain(|o| !f.contains(o));
            per_verse[vi - 1].extend(f);
            tail_moved += 1;
        }
    }
    // a short last line that comes after the verse's sentence has ended ("...through him. up,")
    for vi in 1..verses.len() {
        if verses[vi - 1].book != verses[vi].book || per_verse[vi].len() < 4 { continue; }
        let ws = &per_verse[vi];
        let last_line = toks[opos[*ws.last().unwrap()]].line;
        let tail: Vec<usize> = ws.iter().rev().take_while(|&&o| toks[opos[o]].line == last_line).copied().collect::<Vec<_>>().into_iter().rev().collect();
        if tail.len() > 2 || tail.len() == ws.len() { continue; }
        let before = &toks[opos[ws[ws.len() - tail.len() - 1]]].raw;
        let prev_end = per_verse[vi - 1].last().map(|&o| toks[opos[o]].raw.clone()).unwrap_or_default();
        if before.ends_with(['.', '?', '!', '"', '”']) && !prev_end.is_empty() && !prev_end.ends_with(['.', '?', '!', '"', '”', '’', '\'', ';', ':', ',']) {
            per_verse[vi].retain(|o| !tail.contains(o));
            per_verse[vi - 1].extend(tail);
            tail_moved += 1;
        }
    }
    eprintln!("lone words put back: {tail_moved}");
    // Stray lines from another verse inside this one (Psalm 24:9's "Lift up your heads" inside 23:6):
    // move them to that verse when it is missing them, otherwise drop them.
    let mut dropped_strays = 0;
    for vi in 0..verses.len() {
        let target = long_words(vi);
        let mut groups: Vec<Vec<usize>> = vec![];
        for &o in &per_verse[vi] {
            let l = toks[opos[o]].line;
            if groups.last().map(|g: &Vec<usize>| toks[opos[*g.last().unwrap()]].line == l && o - g.last().unwrap() < 30).unwrap_or(false) { groups.last_mut().unwrap().push(o); } else { groups.push(vec![o]); }
        }
        if groups.len() < 2 { continue; }
        let lo = vi.saturating_sub(15);
        let hi = (vi + 15).min(verses.len() - 1);
        let mut dest: Vec<Option<usize>> = vec![None; groups.len()];
        let mut stray = vec![false; groups.len()];
        for (gi, g) in groups.iter().enumerate() {
            let longn = g.iter().filter(|&&o| it.words[oids[o] as usize].len() > 3).count();
            if longn >= 3 && overlap(g, &target) == 0.0 {
                // the nearby verse it fits best; prefer one that is missing words
                let best = (lo..=hi).filter(|&nv| nv != vi && verses[nv].book == verses[vi].book)
                    .map(|nv| (overlap(g, &long_words(nv)) + if cover(&per_verse[nv], &long_words(nv)) < 0.7 { 0.2 } else { 0.0 }, nv))
                    .fold((0.0, 0), |a, b| if b.0 > a.0 { b } else { a });
                if best.0 >= 0.6 {
                    stray[gi] = true;
                    if cover(&per_verse[best.1], &long_words(best.1)) < 0.7 { dest[gi] = Some(best.1); }
                }
            }
        }
        // the line right after a stray that also shares nothing with this verse goes with it
        for gi in 1..groups.len() { if stray[gi - 1] && !stray[gi] && overlap(&groups[gi], &target) == 0.0 && groups[gi].len() <= 6 { stray[gi] = true; dest[gi] = dest[gi - 1]; } }
        if !stray.iter().any(|&s| s) || stray.iter().all(|&s| s) { continue; }
        for (gi, g) in groups.iter().enumerate() {
            if !stray[gi] { continue; }
            per_verse[vi].retain(|o| !g.contains(o));
            match dest[gi] { Some(nv) => { per_verse[nv].extend(g.iter().copied()); per_verse[nv].sort(); moved_lines += 1; } None => dropped_strays += 1 }
        }
    }
    let mut out_text: Vec<String> = vec![String::new(); verses.len()];
    let mut conf: Vec<f64> = vec![0.0; verses.len()];
    let mut recovered = 0;
    let mut reordered = 0;
    let mut fragments_ordered = 0;
    for (vi, v) in verses.iter().enumerate() {
        if per_verse[vi].is_empty() { continue; }
        // Pieces gathered from different places in the file (swapped blocks): drop strays that belong
        // to another verse, and put the rest in the order the guide verse gives.
        {
            let mut frags: Vec<Vec<usize>> = vec![];
            for &o in &per_verse[vi] {
                if frags.last().map(|f: &Vec<usize>| o - f.last().unwrap() <= 30).unwrap_or(false) { frags.last_mut().unwrap().push(o); } else { frags.push(vec![o]); }
            }
            if frags.len() >= 2 {
                let target = long_words(vi);
                let mut keep: Vec<Vec<usize>> = vec![];
                for f in frags {
                    let longn = f.iter().filter(|&&o| it.words[oids[o] as usize].len() > 3).count();
                    if longn >= 3 && overlap(&f, &target) < 0.15 {
                        let lo = vi.saturating_sub(15);
                        let hi = (vi + 15).min(verses.len() - 1);
                        let elsewhere = (lo..=hi).filter(|&nv| nv != vi).map(|nv| overlap(&f, &long_words(nv))).fold(0.0, f64::max);
                        if elsewhere >= 0.6 { dropped_strays += 1; continue; }
                    }
                    keep.push(f);
                }
                if keep.len() >= 2 {
                    let keys: Vec<Option<f64>> = keep.iter().map(|f| {
                        let rs: Vec<f64> = f.iter().filter_map(|&o| {
                            let w = oids[o];
                            if it.words[w as usize].len() < 3 { return None; }
                            let hits: Vec<usize> = (v.start..v.end).filter(|&r| ref_ids[r] == w).collect();
                            if hits.len() == 1 { Some(hits[0] as f64) } else { None }
                        }).collect();
                        if rs.len() >= 2 { Some(rs.iter().sum::<f64>() / rs.len() as f64) } else { None }
                    }).collect();
                    if keys.iter().all(|k| k.is_some()) {
                        let mut idx: Vec<usize> = (0..keep.len()).collect();
                        idx.sort_by(|&a, &b| keys[a].partial_cmp(&keys[b]).unwrap());
                        if idx.windows(2).any(|w| w[0] > w[1]) { fragments_ordered += 1; }
                        keep = idx.into_iter().map(|i| keep[i].clone()).collect();
                    }
                }
                per_verse[vi] = keep.into_iter().flatten().collect();
                if per_verse[vi].is_empty() { continue; }
            }
        }
        // The scan sometimes swaps short lines inside a verse ("And God said, / there was light. /
        // "Let there be light," and"). Put the lines back in the order the guide Bible says,
        // but only when every line has matched words and the change is clear-cut.
        {
            let ws0 = &per_verse[vi];
            let mut groups: Vec<Vec<usize>> = vec![];
            for &o in ws0 {
                let l = toks[opos[o]].line;
                if groups.last().map(|g: &Vec<usize>| toks[opos[*g.last().unwrap()]].line == l && o - g.last().unwrap() < 30).unwrap_or(false) { groups.last_mut().unwrap().push(o); } else { groups.push(vec![o]); }
            }
            if groups.len() >= 2 && groups.len() <= 6 {
                // where each line's words sit in the guide verse (a swapped line can't be matched in order,
                // so look the words up directly)
                let keys: Vec<Option<f64>> = groups.iter().map(|g| {
                    // only words that appear once in the guide verse give a clear position
                    let rs: Vec<f64> = g.iter().filter_map(|&o| {
                        let w = oids[o];
                        if it.words[w as usize].len() < 3 { return None; }
                        let hits: Vec<usize> = (v.start..v.end).filter(|&r| ref_ids[r] == w).collect();
                        if hits.len() == 1 { Some(hits[0] as f64) } else { None }
                    }).collect();
                    let known = g.iter().filter(|&&o| it.words[oids[o] as usize].len() >= 3).count();
                    // most of the line's longer words must belong to this verse, or it's a stray piece
                    let in_verse = g.iter().filter(|&&o| it.words[oids[o] as usize].len() >= 3 && ref_ids[v.start..v.end].contains(&oids[o])).count();
                    if !rs.is_empty() && in_verse >= 1 && in_verse * 4 >= known { Some(rs.iter().sum::<f64>() / rs.len() as f64) } else { None }
                }).collect();
                if std::env::var("DBG").ok().as_deref() == Some(&format!("{}:{}:{}", v.book, v.chapter, v.verse)) {
                    for (g, k) in groups.iter().zip(&keys) { eprintln!("DBG {:?} | {}", k, g.iter().map(|&o| toks[opos[o]].raw.as_str()).collect::<Vec<_>>().join(" ")); }
                }
                // clear-cut only: some line sits well before the line above it
                let swapped = keys.windows(2).any(|w| match (w[0], w[1]) { (Some(a), Some(b)) => a > b + 1.5, _ => false });
                if swapped && keys.iter().all(|k| k.is_some()) {
                    let mut idx: Vec<usize> = (0..groups.len()).collect();
                    idx.sort_by(|&a, &b| keys[a].partial_cmp(&keys[b]).unwrap());
                    // The scan only swaps short wrapped lines; full lines staying in their order means a
                    // real swap. If full lines would move, the translation just words it differently.
                    let long: Vec<usize> = idx.iter().copied().filter(|&i| groups[i].len() > 4).collect();
                    if long.windows(2).all(|w| w[0] < w[1]) {
                        let new: Vec<usize> = idx.iter().flat_map(|&i| groups[i].clone()).collect();
                        per_verse[vi] = new;
                        reordered += 1;
                    }
                }
            }
        }
        let ws = &per_verse[vi];
        // a verse whose words came from more than one place in the file was put back together
        if ws.windows(2).any(|w| w[1] - w[0] > 60) { recovered += 1; }
        let words: Vec<String> = ws.iter().map(|&o| fix_word(&toks[opos[o]].raw, r_of[o].map(|r| (&ref_raw[r], ref_ids[r])), toks[opos[o]].id, &vocab, &lord, &it)).collect();
        out_text[vi] = tidy(&words.join(" "));
        // score: how many of the reference verse's longer words appear in what we built
        let refw: std::collections::HashSet<u32> = ref_ids[v.start..v.end].iter().copied().filter(|&w| it.words[w as usize].len() > 3).collect();
        let have: std::collections::HashSet<u32> = ws.iter().map(|&o| oids[o]).collect();
        let hit = refw.iter().filter(|w| have.contains(w)).count();
        conf[vi] = if refw.is_empty() { if ws.is_empty() { 0.0 } else { 1.0 } } else { hit as f64 / refw.len() as f64 };
        // too many words for the verse means text from elsewhere crept in
        let extra = ws.len() as f64 / ((v.end - v.start).max(1) as f64);
        if extra > 2.2 { conf[vi] = conf[vi].min(0.3); }
    }
    let _ = (&opos, &tok2o);
    eprintln!("stray pieces dropped: {dropped_strays}, verses with pieces put in order: {fragments_ordered}, verses with lines reordered: {reordered}");
    // ---- report ----
    let total = verses.len();
    let good = conf.iter().filter(|&&c| c >= 0.4).count();
    let fair = conf.iter().filter(|&&c| (0.2..0.4).contains(&c)).count();
    let empty = out_text.iter().filter(|t| t.trim().is_empty()).count();
    let bad = total - good - fair;
    let mut rep = String::new();
    rep += &format!("{title}\nReference used for verse layout: {refname}\n\n");
    rep += &format!("Verses: {total}\n  good (most words line up): {good} ({:.1}%)\n  fair: {fair} ({:.1}%)\n  poor or missing: {bad} ({:.1}%), of which empty: {empty}\nMoved verses put back: {recovered}\n\n", 100.0 * good as f64 / total as f64, 100.0 * fair as f64 / total as f64, 100.0 * bad as f64 / total as f64);
    // per book
    rep += "Per book (good %):\n";
    for (bi, bn) in book_names.iter().enumerate() {
        let idx: Vec<usize> = (0..total).filter(|&i| verses[i].book == bi).collect();
        let g = idx.iter().filter(|&&i| conf[i] >= 0.4).count();
        rep += &format!("  {:<18} {:>5.1}%  ({} of {})\n", bn, 100.0 * g as f64 / idx.len() as f64, g, idx.len());
    }
    rep += "\nSamples:\n";
    for &(b, c, v) in &[(0usize, 1u32, 1u32), (0, 1, 3), (0, 1, 9), (18, 23, 1), (18, 23, 4), (42, 3, 16), (44, 8, 28), (65, 21, 4)] {
        if let Some(i) = verses.iter().position(|x| x.book == b && x.chapter == c && x.verse == v) {
            rep += &format!("  {} {}:{} [{:.2}] {}\n", book_names[b], c, v, conf[i], out_text[i]);
        }
    }
    rep += "\nPoorest verses (first 60):\n";
    let mut worst: Vec<usize> = (0..total).filter(|&i| conf[i] < 0.2).collect();
    worst.truncate(60);
    for i in worst { let v = &verses[i]; rep += &format!("  {} {}:{} [{:.2}] {}\n", book_names[v.book], v.chapter, v.verse, conf[i], out_text[i].chars().take(140).collect::<String>()); }
    fs::write(report_path, &rep).unwrap();

    // ---- output Bible JSON ----
    let mut books = vec![];
    for (bi, bn) in book_names.iter().enumerate() {
        let mut chapters: Vec<Value> = vec![];
        let mut cur_ch = 0;
        for (i, v) in verses.iter().enumerate().filter(|(_, v)| v.book == bi) {
            if v.chapter != cur_ch { chapters.push(json!({"chapter": v.chapter, "verses": []})); cur_ch = v.chapter; }
            // verses that came out empty are left out (better than a blank slide)
            if !out_text[i].trim().is_empty() { chapters.last_mut().unwrap()["verses"].as_array_mut().unwrap().push(json!({"verse": v.verse, "text": out_text[i]})); }
        }
        books.push(json!({"name": bn, "chapters": chapters}));
    }
    fs::write(out_path, serde_json::to_vec(&json!({"translation": title, "books": books})).unwrap()).unwrap();
    // per-verse text and score, used to merge two scans of the same translation
    fs::write(format!("{out_path}.scores.json"), serde_json::to_vec(&json!(verses.iter().enumerate().map(|(i, v)| json!([v.book, v.chapter, v.verse, conf[i], out_text[i]])).collect::<Vec<_>>())).unwrap()).unwrap();
    println!("{rep}");
}

/// Unique k-word sequences shared by both ranges, kept only if they run in the same order.
fn anchors(o: &[u32], o0: usize, o1: usize, r: &[u32], r0: usize, r1: usize, k: usize) -> Vec<(usize, usize)> {
    if o1 < o0 + k || r1 < r0 + k { return vec![]; }
    let key = |s: &[u32]| s.iter().fold(1469598103934665603u64, |h, &x| (h ^ x as u64).wrapping_mul(1099511628211));
    let mut rc: HashMap<u64, (u32, usize)> = HashMap::new();
    for i in r0..=r1 - k { let e = rc.entry(key(&r[i..i + k])).or_insert((0, i)); e.0 += 1; }
    let mut oc: HashMap<u64, (u32, usize)> = HashMap::new();
    for i in o0..=o1 - k { let e = oc.entry(key(&o[i..i + k])).or_insert((0, i)); e.0 += 1; }
    let mut cand: Vec<(usize, usize)> = oc.iter().filter_map(|(h, &(n, oi))| {
        if n != 1 { return None; }
        rc.get(h).filter(|&&(m, _)| m == 1).map(|&(_, ri)| (oi, ri))
    }).collect();
    cand.sort();
    // longest increasing subsequence on reference position
    let mut tails: Vec<usize> = vec![];
    let mut prev: Vec<usize> = vec![usize::MAX; cand.len()];
    let mut tail_idx: Vec<usize> = vec![];
    for (i, &(_, rv)) in cand.iter().enumerate() {
        let p = tails.partition_point(|&t| t < rv);
        if p > 0 { prev[i] = tail_idx[p - 1]; }
        if p == tails.len() { tails.push(rv); tail_idx.push(i); } else { tails[p] = rv; tail_idx[p] = i; }
    }
    let mut out = vec![];
    let mut cur = *tail_idx.last().unwrap_or(&usize::MAX);
    while cur != usize::MAX { out.push(cand[cur]); cur = prev[cur]; }
    out.reverse();
    // expand each anchor to all k words
    let mut full = vec![];
    for (oi, ri) in out { for j in 0..k { full.push((oi + j, ri + j)); } }
    full.dedup_by(|a, b| a.0 <= b.0 || a.1 <= b.1);
    full
}

/// Word-by-word alignment (edit distance) of a small stretch.
fn dp_align(o: &[u32], r: &[u32], o0: usize, r0: usize, it: &Interner, out: &mut Vec<(usize, usize)>) {
    let (n, m) = (o.len(), r.len());
    let cost = |a: u32, b: u32| -> u32 {
        if a == b { return 0; }
        let (x, y) = (&it.words[a as usize], &it.words[b as usize]);
        if x.len() >= 4 && y.len() >= 4 && (x[..4] == y[..4] || x[x.len() - 4..] == y[y.len() - 4..]) { 1 } else { 3 }
    };
    let mut d = vec![0u32; (n + 1) * (m + 1)];
    let w = m + 1;
    for i in 0..=n { d[i * w] = i as u32; }
    for j in 0..=m { d[j] = j as u32; }
    for i in 1..=n {
        for j in 1..=m {
            let a = d[(i - 1) * w + j - 1] + cost(o[i - 1], r[j - 1]);
            let b = d[(i - 1) * w + j] + 1;
            let c = d[i * w + j - 1] + 1;
            d[i * w + j] = a.min(b).min(c);
        }
    }
    let (mut i, mut j) = (n, m);
    let mut got = vec![];
    while i > 0 && j > 0 {
        let c = cost(o[i - 1], r[j - 1]);
        if d[i * w + j] == d[(i - 1) * w + j - 1] + c && c <= 1 { got.push((o0 + i - 1, r0 + j - 1)); i -= 1; j -= 1; }
        else if d[i * w + j] == d[(i - 1) * w + j - 1] + c { i -= 1; j -= 1; }
        else if d[i * w + j] == d[(i - 1) * w + j] + 1 { i -= 1; }
        else { j -= 1; }
    }
    got.reverse();
    out.extend(got);
}

/// Repair a misread word: "LonD" -> "LORD", "ће" -> "the" (using the lined-up reference word when close).
fn fix_word(raw: &str, aligned: Option<(&String, u32)>, id: u32, vocab: &std::collections::HashSet<u32>, lord: &Regex, it: &Interner) -> String {
    // strip leftovers of garbled verse numbers / footnote marks at the start
    let mut w: String = raw.trim_start_matches(|c: char| matches!(c, '?' | '^' | '*' | '!' | '»' | '«' | '>' | '<' | '°' | '§' | '¥' | '£' | '™' | '|' | '/' | '\\' | ']' | '}' | '~' | '+' | '=' | '#' | '%' | '&' | '@')).to_string();
    w = w.replace(['^', '*', '§', '¥', '°', '™'], "");
    let core: String = w.chars().filter(|c| c.is_alphabetic()).collect();
    // a garbled LORD ("LonD", "LoRp") - but a real "Lord" stays as it is
    if lord.is_match(&core) && core != "Lord" {
        let (a, b) = w.split_at(w.find(|c: char| c.is_alphabetic()).unwrap_or(0));
        let tail: String = b.chars().skip_while(|c| c.is_alphabetic()).collect();
        return format!("{a}LORD{tail}");
    }
    // a lone "|" is a misread "I"
    if raw == "|" { return "I".into(); }
    // capital I misread as a small l: "ln" -> "In", "lsaac" -> "Isaac"
    if id != u32::MAX && !vocab.contains(&id) && core.starts_with('l') {
        let fixed = format!("i{}", &it.words[id as usize][1..]);
        if it.map.get(&fixed).map(|f| vocab.contains(f)).unwrap_or(false) {
            return w.replacen('l', "I", 1);
        }
    }
    // swap a misread word for the guide's word (only for scans; a clean digital text keeps its own words)
    if id != u32::MAX && !vocab.contains(&id) && std::env::var("CLEAN_NO_ALIGNFIX").is_err() {
        if let Some((rw, rid)) = aligned {
            let x = &it.words[id as usize];
            let y = &it.words[rid as usize];
            if lev(x, y) <= 2 && !rw.is_empty() {
                let lead: String = w.chars().take_while(|c| !c.is_alphabetic()).collect();
                let tail: String = w.chars().rev().take_while(|c| !c.is_alphabetic()).collect::<Vec<_>>().into_iter().rev().collect();
                let mut word = rw.clone();
                if core.chars().next().map(|c| c.is_lowercase()).unwrap_or(false) && rw != "LORD" && rw != "God" {
                    word = word.to_lowercase();
                }
                return format!("{lead}{word}{tail}");
            }
        }
    }
    w.chars().map(|c| match c { 'е' => 'e', 'о' => 'o', 'а' => 'a', 'р' => 'p', 'с' => 'c', 'у' => 'y', 'х' => 'x', 'һ' => 'h', 'і' => 'i', 'ћ' => 'h', _ => c }).collect()
}

fn lev(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i; b.len() + 1];
        for j in 1..=b.len() { cur[j] = (prev[j - 1] + (a[i - 1] != b[j - 1]) as usize).min(prev[j] + 1).min(cur[j - 1] + 1); }
        prev = cur;
    }
    prev[b.len()]
}

/// Spacing and stray marks: footnote-style quote marks before a lowercase word mid-sentence are dropped.
fn tidy(s: &str) -> String {
    let mut out: Vec<String> = vec![];
    for w in s.split_whitespace() {
        let mut w = w.to_string();
        let prev_punct = out.last().map(|p: &String| p.ends_with([',', ':', ';', '.', '?', '!', '—'])).unwrap_or(true);
        if (w.starts_with('“') || w.starts_with('‘')) && !prev_punct && w.chars().nth(1).map(|c| c.is_lowercase()).unwrap_or(false) {
            w = w.chars().skip(1).collect();
        }
        if w.is_empty() { continue; }
        out.push(w);
    }
    let mut t = out.join(" ").replace("\u{1} ", "").replace('\u{1}', "");
    // a stray quote mark in front of the first word with no matching close ("'Abraham took...")
    for (open, close) in [('\'', '\''), ('‘', '’')] {
        if t.starts_with(open) && t.chars().skip(1).next().map(|c| c.is_alphabetic()).unwrap_or(false) && !t[open.len_utf8()..].contains(close) {
            t = t[open.len_utf8()..].to_string();
        }
    }
    for (a, b) in [(" ,", ","), (" .", "."), (" ;", ";"), (" :", ":"), (" ?", "?"), (" !", "!"), ("“ ", "“"), (" ”", "”"), ("( ", "("), (" )", ")")] { t = t.replace(a, b); }
    t.trim().to_string()
}

/// (scanned pos, ref pos) for k-word sequences that occur exactly once in each text.
fn unique_pairs(o: &[u32], r: &[u32], k: usize) -> Vec<(usize, usize)> {
    let key = |s: &[u32]| s.iter().fold(1469598103934665603u64, |h, &x| (h ^ x as u64).wrapping_mul(1099511628211));
    let mut rc: HashMap<u64, (u32, usize)> = HashMap::new();
    for i in 0..r.len().saturating_sub(k - 1) { let e = rc.entry(key(&r[i..i + k])).or_insert((0, i)); e.0 += 1; }
    let mut oc: HashMap<u64, (u32, usize)> = HashMap::new();
    for i in 0..o.len().saturating_sub(k - 1) { let e = oc.entry(key(&o[i..i + k])).or_insert((0, i)); e.0 += 1; }
    oc.iter().filter_map(|(h, &(n, oi))| if n == 1 { rc.get(h).filter(|&&(m, _)| m == 1).map(|&(_, ri)| (oi, ri)) } else { None }).collect()
}

/// Longest run of pairs whose reference positions go up as the scanned positions do.
fn lis(c: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut tails: Vec<usize> = vec![];
    let mut tail_idx: Vec<usize> = vec![];
    let mut prev = vec![usize::MAX; c.len()];
    for (i, &(_, rv)) in c.iter().enumerate() {
        let p = tails.partition_point(|&t| t < rv);
        if p > 0 { prev[i] = tail_idx[p - 1]; }
        if p == tails.len() { tails.push(rv); tail_idx.push(i); } else { tails[p] = rv; tail_idx[p] = i; }
    }
    let mut out = vec![];
    let mut cur = *tail_idx.last().unwrap_or(&usize::MAX);
    while cur != usize::MAX { out.push(c[cur]); cur = prev[cur]; }
    out.reverse();
    out
}
