# Lessons

- Bash heredocs in this environment collapsed `\\` escapes, which put raw newlines into JS strings and broke the app at load. Write helper scripts with the Write tool, and syntax-check every module (`node --input-type=module --check < file`) before testing in the browser.
- A save started as the page closes only survives if it's one IndexedDB transaction, started without awaits and flushed with `transaction.commit()`. Chained puts lose everything after the first. Test it by reloading immediately after an edit.
- Saved undo must never outlive the structure it refers to: keep only the unbroken run of steps since the last resize/add/remove, and skip any step that doesn't fit the current canvas.
- Programmatic `focus()` and synthetic key events are unreliable in a background test window. Test keyboard access with real key presses.
- Artifact viewers block downloads and script-driven saves. Anything that writes a file must fail politely there and point to the browser autosave or the local copy.
- Measure a claimed problem before fixing it. The test report said imported noise was "lost"; measuring showed it kept its loudness within 3 dB, and the planned fix changed it by 0.08 dB. Don't ship fixes for problems you haven't reproduced.
- Test beat trackers on a kick/snare groove, not just clicks: alternating hits are where half-speed errors show up, and narrow low kicks vanish unless the spectrum is pooled into bands first.
