# DOCUMATE — Intelligent Document Assistant

This repository contains **two ready-to-use editions** of DOCUMATE:

1. **Web Edition (`public/`) — Ready for Netlify & GitHub Pages**
   - Runs 100% in the browser using IndexedDB (no backend server required).
   - Preserves all core features: account isolation & one-click Demo mode, PDF/DOCX/TXT/Image/ZIP upload, SHA-256 duplicate detection, auto-classification, tagging, expiry date detection, Expiry Radar & reminders (`.ics` export + browser notifications), Smart TF-IDF search with synonyms & fuzzy matching, Reading Desk with plain-English summaries & Web Speech API read-aloud, Voice search, optional Google Gemini AI Q&A (user-provided key stored only in browser `localStorage`), nested folders, charts, and Light/Dark mode.
   - Deployed cleanly from `public/` via `netlify.toml`.

2. **Local Python Edition (`app.py`, `ai.py`, `tts.py`, `templates/index.html`)**
   - Original Flask + SQLite + PyMuPDF + Tesseract/RapidOCR + pyttsx3 desktop/local app.

## Deploy to Netlify

Because `netlify.toml` sets `publish = "public"`, you can deploy straight from GitHub:

1. Open Netlify → **Add new site** → **Import an existing project** → choose this GitHub repository.
2. Netlify will auto-detect `publish = "public"` with no build command required.
3. Click **Deploy site** to get your live `https://<site>.netlify.app` URL.

## Run Locally (Web Edition)

```bash
python3 -m http.server 8000 --directory public
```
Open http://127.0.0.1:8000

## Run Locally (Python Flask Edition)

1. Install Python 3.10+.
2. For images and scanned PDFs, install Tesseract OCR (or rely on `rapidocr` installed via `pip`).
3. In this folder:
   ```bash
   python -m venv venv
   source venv/bin/activate   # Windows: venv\Scripts\activate
   pip install -r requirements.txt
   ```
4. Optional Gemini API key for summaries and Q&A:
   ```bash
   export GEMINI_API_KEY=your_key   # Windows: set GEMINI_API_KEY=your_key
   ```
5. Run:
   ```bash
   python app.py
   ```
   Open http://127.0.0.1:5000

## Project Structure

- `public/` — Static Netlify-ready browser edition (`index.html`, `styles.css`, `engine.js`, `app.js`, `samples/`)
- `netlify.toml` — Netlify deployment configuration
- `app.py` — Flask server, database schema, login, folders, documents, dashboard, access control
- `ai.py` — Python text extraction, OCR, classification, tags, expiry, quality, search, Gemini
- `tts.py` — Offline text-to-speech helper (`pyttsx3`) for the Python edition
- `templates/index.html` — Original Flask web interface
- `samples/` — Sample PDF and text documents
