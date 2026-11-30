# Bible text tools (not part of the app)

Used to turn scanned or PDF copies of a Bible translation into the app's JSON format.
The Bible texts themselves are copyrighted and are never committed here.

- `examples/clean_bible.rs` - rebuilds verses from messy scan text by lining it up with a guide Bible (KJV/BSB).
- `parse_niv.py` - reads a PDF's text layer (pdftotext) verse by verse: `1984` or `2011` layout; `NOFIT=1` / `HEAD=1` give independent variants.
- `crosscheck.py` - compares several readings verse by verse; agreeing readings confirm a verse, otherwise the best match to the guide wins. `OVERRIDES=file.json` applies hand fixes copied from the source.
- `merge.ps1` - older merge of two cleaned scans.

Check a library's Bibles load in the app: `SF_LIB="<library folder>" cargo test --release library_bibles -- --ignored --nocapture`
