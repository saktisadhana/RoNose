---
title: RoNose ML
emoji: 🍞
colorFrom: yellow
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

# RoNose ML service

Trains and predicts the two RoNose models from the 6-number features the dashboard sends. It never reads
Firestore and never sees readings, e-mail addresses, or photos.

- `GET /health` version, no login.
- `GET /v1/model` summary of this account's models.
- `POST /v1/train` `{supervised?: [{runId, sampleId, label, features[6], firmwareStatus}], dayzero?: [{runId, sampleId, features[6]}]}`
- `POST /v1/predict` `{features[6]}` returns the 3-class label (if trained) and the day-0 similarity.

Every `/v1/*` call needs `Authorization: Bearer <Firebase ID token>`. `ml.py` mirrors `src/supervisedModel.mjs` and
`src/dayZeroReference.mjs`; `tests/test_parity.py` replays `tests/fixtures/parity.json`, generated from the JS code with
`node scripts/make_ml_fixture.mjs`.

## Local

```sh
npm run emulators   # terminal 1
npm run ml:local    # terminal 2
npm run dev:local   # terminal 3
```

Tests: `uv run --no-project --with-requirements requirements.txt --with pytest --with httpx pytest` inside `ml-service/`.

## Hosting status

Not hosted and not called by the site, which trains and predicts in the browser. The site wiring is in commit `b07cad6`;
Hugging Face needs PRO for Docker Spaces, and Render asks for a credit card to verify, even on the free plan.

## Deploy on Render (free plan, card needed to verify)

1. Push this repository to GitHub (it is public, so Render needs no GitHub permission).
2. In Render: New > Blueprint, pick the repository. It reads [`render.yaml`](../render.yaml) at the root (free plan, Singapore).
3. When asked, enter `ML_ALLOWED_UIDS` (your Firebase uid). Never set `ML_ALLOW_EMULATOR`.
4. After the first deploy, `https://<service>.onrender.com/health` returns the service version. Build the site with
   `VITE_ML_URL=https://<service>.onrender.com`.

Free web services sleep after 15 minutes idle (about a minute to wake) and lose their disk; see the note below.

## Deploy to a Hugging Face Space (Docker, needs PRO)

1. Create a Space, SDK Docker, public (the browser calls it directly). The Space holds code only, no secrets.
2. Push the contents of `ml-service/` (not the repository root) to the Space.
3. In the Space settings, add variables:
   - `ML_ALLOWED_UIDS`: comma-separated Firebase UIDs allowed to use it (leave empty to allow any signed-in account).
   - `FIREBASE_PROJECT_ID`: `ronose-iot` (the default).
   - Never set `ML_ALLOW_EMULATOR` there.
4. Build the site with `VITE_ML_URL=https://<user>-<space>.hf.space` (see `.env.production`).

A free Space sleeps when idle and loses its disk on restart. The site notices a forgotten model and retrains from the
features it keeps in Firestore, so nothing is lost; the first request after sleeping can take about a minute.
