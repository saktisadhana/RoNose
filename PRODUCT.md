# RoNose

<!-- impeccable:product-schema 1 -->

## Purpose

RooNose (Roti + Nose) is a proposed ESP32 e-nose prototype for monitoring bread samples. Its goal is to make changes in the sensor readings visible on a phone before visible mold appears. This is the proposal's goal, not a validated detection or food-safety claim.

## Users

The initial design assumption is a project teammate or demo operator checking a bread sample on a phone: what does the prototype report, is that reading current, and what changed relative to the baseline? A wider audience has not been confirmed.

## Workflow

The proposal describes a clean-air baseline, periodic readings from six MQ sensors (MQ-3, MQ-2, MQ-4, MQ-5, MQ-8, MQ-9), and a Firebase-backed phone view. The three proposed status labels are **Segar**, **Waspada**, and **Berjamur**. Treat them as prototype classifications, not advice about whether bread is safe to eat.

## Constraints

- The hosted Vite + React dashboard uses Firebase Auth and Cloud Firestore. Windows lab PCs can use direct Web Serial for cloud capture. Express/SQLite and the legacy USB bridge remain a separate local path.
- The dashboard distinguishes demo ADC counts from device millivolts. It displays the firmware-reported sample classification and phase rather than computing either. It does not infer concentrations, calibration, or device connectivity.
- Default interface copy to Bahasa Indonesia. Keep device IDs and sensor names literal. Distinguish simulated data from measured data and source assumptions from verified behavior.

## Source

[Project proposal slide deck](<Project Context/PPT IDE E-NOSE ROTI_RIFQI DWI MUSLIM_5027251077.pdf>). Use it for the proposed product scope; do not treat its literature references or AI illustration as proof of implementation.
