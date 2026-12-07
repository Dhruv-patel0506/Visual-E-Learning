# LiveBoard desktop (Windows and Mac)

The LiveBoard Buddy over the **whole screen**: it looks at the screen when the student asks, points, draws boxes,
circles and arrows over any app (an editor, a spreadsheet, a PDF), and floats live 3D models beside them. Only the
small panel in the corner takes clicks; everything else passes through to the apps below.

It is a thin wrapper: the page, the AI and the keys all live on your LiveBoard server, so an update to the server is
an update to every desktop. Nothing about a school is built in.

- **First run**: enter the LiveBoard address (https://…) and the class code, or paste the class link. Change them
  later with ⚙ in the panel. For testing: `--server=http://localhost:8080 --class=CODE`.
- **Shortcuts**: Ctrl+Shift+Space (⌘⇧Space) to ask; Ctrl+Shift+H to hide or show.
- **Privacy**: a screenshot is taken only when the student asks, sent to the class server, and not stored. The
  buddy's own drawings are excluded from screenshots.
- **Mac**: the first question asks for Screen Recording permission (System Settings → Privacy & Security → Screen
  Recording → LiveBoard), then reopen the app.
- **No key yet?** The server's demo mode answers with sample marks and a sample 3D model, free.

Build: GitHub Actions (`.github/workflows/liveboard-desktop.yml`) makes the Windows installer and the Mac disk
images on every change; download them from the run, or from the "LiveBoard desktop (latest)" release. Locally:
`npm ci && npm start` (or `npm run dist:win` on Windows, `npm run dist:mac` on a Mac).

Not yet: voice input in the desktop app (typing works; the web page has 🎤), code signing, and auto-update.
