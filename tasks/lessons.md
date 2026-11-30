# Lessons

- Bash heredocs in this environment collapsed `\\` escapes, which put raw newlines into JS strings and broke the app at load. Write helper scripts with the Write tool, and syntax-check every module (`node --input-type=module --check < file`) before testing in the browser.
- Artifact viewers block downloads and script-driven saves. Anything that writes a file must fail politely there and point to the browser autosave or the local copy.
