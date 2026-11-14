# Backend setup notes

- Use Python 3.12 for the currently verified local environment.
- Create and activate a virtual environment before installing `requirements.txt`.
- TA-Lib is required by `indicators/technical_analysis.py`.
- On Windows, use a TA-Lib package version compatible with your Python version and platform.
- `requirements.txt` includes the direct runtime packages used by MongoDB-backed auth and the API.
- The app uses Yahoo Finance for the existing price/history integration and for available financial news. Provider errors, missing stories and stale alert quotes are reported as unavailable; they are not replaced with sample values.
- Price alerts are polled by the running FastAPI process every 60 seconds and persisted in MongoDB. Run a single API worker unless alert monitoring is moved to a dedicated distributed scheduler.
- Do not commit virtual environments, local wheel files, or `.env` secrets.
