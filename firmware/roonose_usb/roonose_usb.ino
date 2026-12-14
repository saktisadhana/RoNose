#include <Wire.h>
#include <Adafruit_ADS1X15.h>
#include <Ticker.h>
#include <Preferences.h>
#include "device_wifi.h"

// RoNose PCB V1.0, ESP32-C3 Super Mini. USB CDC On Boot must be enabled.
constexpr int SDA_PIN = 6, SCL_PIN = 7, RELAY_PIN = 10;
constexpr unsigned long WARMUP_MS = 60000, TICK_MS = 1000;
// V5: sampling length is fixed per run; purge ends once every channel is back near baseline.
constexpr int EXPLORE_MAX_SECONDS = 3600, ELAPSED_LIMIT = 86399;
// With HOLD 1 a dataset run waits in TAHAN after sampling until PURGE arrives; this cap starts the purge anyway.
constexpr int HOLD_MAX_SECONDS = 600;
struct Config { int sampling = 60, purgeMin = 30, purgeMax = 300, recoverPct = 105; } config;
struct Channel { uint8_t adc, pin; };
// CSV pin order: MQ-2, MQ-3, MQ-4, MQ-5, MQ-8, MQ-9.
constexpr Channel CHANNELS[] = {{0,0}, {1,0}, {1,1}, {0,3}, {0,2}, {0,1}};
const char* CONDITIONS[] = {"Udara bersih (kontrol)", "Roti hari ke-0", "Roti hari ke-1",
                            "Roti hari ke-2", "Roti hari ke-3", "Roti hari ke-4",
                            "Roti hari ke-5", "Roti hari ke-6", "Roti hari ke-7"};
constexpr int CONDITION_COUNT = sizeof(CONDITIONS) / sizeof(CONDITIONS[0]);
Adafruit_ADS1115 adc[2];
DeviceWifi deviceWifi;
Ticker pumpCutoff;
constexpr const char* FW_BUILD = "v5-purgepump-1";
float baseline[6], values[6];
bool hasBaseline = false;
enum Phase { WARMUP, CALIBRATING, READY, SAMPLING, PURGE, ADC_ERROR, HOLD };
Phase phase = WARMUP;
unsigned long bootAt, nextTick;
int session = 0, elapsed = 0, condition = 0, trial = 1, runSampling = 60, purgeStart = 0;
bool exploring = false, holdBeforePurge = false;
int holdSeconds = 0;
char command[208];
size_t commandLength = 0;
bool invalidCommand = false;

const char* nameOf(Phase value) {
  switch (value) {
    case WARMUP: return "PEMANASAN";
    case CALIBRATING: return "KALIBRASI";
    case READY: return "SIAP";
    case SAMPLING: return "SAMPLING";
    case PURGE: return "PURGE";
    case HOLD: return "TAHAN";
    default: return "GALAT_ADC";
  }
}

void pumpOff() { digitalWrite(RELAY_PIN, LOW); }

void reportState() {
  Serial.printf("RONOSE_USB_V5,%s,%s,%s\n", nameOf(phase),
                digitalRead(RELAY_PIN) == HIGH ? "ON" : "OFF", deviceWifi.state());
}

void readSensors() {
  for (int i = 0; i < 6; i++) {
    const Channel channel = CHANNELS[i];
    auto& device = adc[channel.adc];
    float sum = 0;
    for (int n = 0; n < 4; n++) sum += device.computeVolts(device.readADC_SingleEnded(channel.pin)) * 1000.0f;
    values[i] = sum / 4.0f;
  }
}

void reportBaseline() {
  Serial.print("BASELINE");
  for (float value : baseline) Serial.printf(",%ld", constrain(lroundf(value), 0L, 6144L));
  Serial.println();
}

void calibrate() {
  phase = CALIBRATING;
  reportState();
  float sum[6] = {};
  for (int n = 0; n < 30; n++) {
    readSensors();
    for (int i = 0; i < 6; i++) sum[i] += values[i];
    delay(50);
  }
  for (int i = 0; i < 6; i++) baseline[i] = max(1.0f, sum[i] / 30.0f);
  hasBaseline = true;
  reportBaseline();
  phase = READY;
}

void reportConfig() {
  Serial.printf("CONFIG,%d,%d,%d,%d\n", config.sampling, config.purgeMin, config.purgeMax, config.recoverPct);
  Serial.printf("BUILD,%s\n", FW_BUILD);
  Serial.printf("HOLD,%d\n", holdBeforePurge ? 1 : 0);
  if (hasBaseline) reportBaseline();
}

void loadConfig() {
  Preferences prefs;
  if (!prefs.begin("roonose-run", true)) return;
  config.sampling = prefs.getInt("sampling", config.sampling);
  config.purgeMin = prefs.getInt("purgeMin", config.purgeMin);
  config.purgeMax = prefs.getInt("purgeMax", config.purgeMax);
  config.recoverPct = prefs.getInt("recover", config.recoverPct);
  prefs.end();
}

bool saveConfig(const char* args) {
  Config next;
  char trailing;
  if (sscanf(args, "%d %d %d %d%c", &next.sampling, &next.purgeMin, &next.purgeMax, &next.recoverPct, &trailing) != 4 ||
      next.sampling < 10 || next.sampling > 600 || next.purgeMin < 10 || next.purgeMax > 300 ||
      next.purgeMin > next.purgeMax || next.recoverPct < 100 || next.recoverPct > 150) return false;
  Preferences prefs;
  if (!prefs.begin("roonose-run")) return false;
  const bool stored = prefs.putInt("sampling", next.sampling) && prefs.putInt("purgeMin", next.purgeMin) &&
    prefs.putInt("purgeMax", next.purgeMax) && prefs.putInt("recover", next.recoverPct);
  prefs.end();
  if (stored) config = next;
  return stored;
}

bool recovered() {
  for (int i = 0; i < 6; i++) if (values[i] > baseline[i] * config.recoverPct / 100.0f) return false;
  return true;
}

// Sampling is over and the pump is off; the sensors are not purged until PURGE arrives (then the pump runs).
void startHold() {
  pumpOff();
  pumpCutoff.detach();
  phase = HOLD;
  holdSeconds = 0;
}

// pumpOn runs the pump through the purge (clean air flushes the chamber) for at most purgeMax seconds; the
// cutoff is independent of the main loop, like the sampling one. Only the purge that follows TAHAN uses it.
void startPurge(bool pumpOn = false) {
  pumpOff();
  pumpCutoff.detach();
  phase = PURGE;
  purgeStart = elapsed;
  if (!pumpOn) return;
  pumpCutoff.once_ms(static_cast<uint32_t>(config.purgeMax) * TICK_MS, pumpOff);
  digitalWrite(RELAY_PIN, HIGH);
}

// DONE,session,samplingSeconds,purgeSeconds,recovered
void finishRun(bool clean) {
  Serial.printf("DONE,%d,%d,%d,%d\n", session, purgeStart, elapsed - purgeStart, clean ? 1 : 0);
  pumpOff();
  pumpCutoff.detach();
  phase = READY;
}

// Status from the pattern across channels, not the size of the response (firmware v5-moldscore-1, 10 Dec 2026).
// Fresh bread (K1-K5 day 0, K13 day 1) and moldy bread (J1 x5, J2, day 7) reach similar mV, and MQ-2/3/9
// sit near the rail, so ratios to the clean-air baseline cannot tell them apart. Moldy bread lowers
// MQ-5 against MQ-8 and MQ-3 against MQ-9. Each ratio is placed on a 0-1 scale on the median of the
// last 10 sampling seconds (from second 19): 0 = lowest fresh value, 1 = median moldy value at s50-59.
//   MQ-5/MQ-8: fresh >= 0.507, moldy median 0.432      MQ-3/MQ-9: fresh >= 0.980, moldy median 0.938
// The score is the mean of both. Fresh never exceeded -0.18; moldy ended at 0.49-1.59.
// WASPADA from 0.25 (a little past the middle), BERJAMUR from 0.45.
// The ratios only mean something with a strong sample signal: near clean air MQ-5/MQ-8 is ~0.27 by itself.
// The gate uses mV, not the clean-air baseline, because a baseline taken before the sensors recover is
// too high and hid moldy J2. Weak fresh K13 peaked at 664/2491 mV, moldy at >= 1249/2823 mV (MQ-5/MQ-8).
// Purge keeps the verdict. Provisional: two moldy loaves; retune as more are recorded.
constexpr float MQ5_MQ8_FRESH = 0.507f, MQ5_MQ8_MOLD = 0.432f, MQ3_MQ9_FRESH = 0.980f, MQ3_MQ9_MOLD = 0.938f;
constexpr float WASPADA_SCORE = 0.25f, BERJAMUR_SCORE = 0.45f, MQ5_SIGNAL_MV = 950.0f, MQ8_SIGNAL_MV = 2650.0f;
constexpr int STATUS_WINDOW = 10, STATUS_FROM = 19; // MQ-5 rises before MQ-8 in the first seconds.
enum { MQ2, MQ3, MQ4, MQ5, MQ8, MQ9 };
float recent[STATUS_WINDOW][6];
int recentCount = 0;
const char* sampleStatus = "SEGAR";

float recentMedian(int channel) {
  float sorted[STATUS_WINDOW];
  for (int n = 0; n < recentCount; n++) {
    int at = n;
    for (; at > 0 && sorted[at - 1] > recent[n][channel]; at--) sorted[at] = sorted[at - 1];
    sorted[at] = recent[n][channel];
  }
  return recentCount % 2 ? sorted[recentCount / 2] : (sorted[recentCount / 2 - 1] + sorted[recentCount / 2]) / 2.0f;
}

const char* classification() {
  float median[6];
  for (int i = 0; i < 6; i++) median[i] = recentMedian(i);
  if (median[MQ5] < MQ5_SIGNAL_MV || median[MQ8] < MQ8_SIGNAL_MV) return "SEGAR";
  const float mq5mq8 = (MQ5_MQ8_FRESH - median[MQ5] / median[MQ8]) / (MQ5_MQ8_FRESH - MQ5_MQ8_MOLD);
  const float mq3mq9 = (MQ3_MQ9_FRESH - median[MQ3] / median[MQ9]) / (MQ3_MQ9_FRESH - MQ3_MQ9_MOLD);
  const float score = (mq5mq8 + mq3mq9) / 2.0f;
  return score >= BERJAMUR_SCORE ? "BERJAMUR" : score >= WASPADA_SCORE ? "WASPADA" : "SEGAR";
}

// Called once per sampling second; purge keeps the last verdict.
void updateStatus() {
  for (int i = 0; i < 6; i++) recent[elapsed % STATUS_WINDOW][i] = values[i];
  recentCount = min(recentCount + 1, STATUS_WINDOW);
  if (elapsed >= STATUS_FROM && recentCount == STATUS_WINDOW) sampleStatus = classification();
}

void printValues() {
  for (float value : values) Serial.printf(",%ld", constrain(lroundf(value), 0L, 6144L));
}

void tick() {
  if (phase == SAMPLING && elapsed >= runSampling) {
    if (holdBeforePurge && !exploring) startHold();
    else startPurge();
  }
  if (phase == HOLD && ++holdSeconds > HOLD_MAX_SECONDS) startPurge(true);
  if (phase == PURGE && elapsed >= ELAPSED_LIMIT) finishRun(false);
  reportState();
  if (phase == WARMUP) Serial.printf("WARMUP,%lu\n", (WARMUP_MS - min(WARMUP_MS, millis() - bootAt)) / 1000);
  if (phase == WARMUP || phase == ADC_ERROR) return;
  readSensors();
  if (phase == PURGE) {
    const int purged = elapsed - purgeStart;
    if (purged >= config.purgeMax || (purged >= config.purgeMin && recovered())) {
      finishRun(purged < config.purgeMax);
      reportState();
    }
  }
  if (phase == READY) {
    Serial.print("LIVE");
    printValues();
    Serial.println();
    return;
  }
  // TAHAN stores nothing and does not advance the run clock, so purge frames start at the sampling length.
  if (phase == HOLD) return;
  if (phase == SAMPLING) updateStatus();
  Serial.printf("CSV,%d,%s,%d,%d,%s", session, CONDITIONS[condition], trial, elapsed, nameOf(phase));
  printValues();
  Serial.printf(",%s\n", sampleStatus);
  elapsed++;
}

void readCommands() {
  for (size_t read = 0; read < sizeof(command) && Serial.available(); read++) {
    const char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      command[commandLength] = '\0';
      int nextCondition, nextTrial, nextSampling = config.sampling;
      char trailing;
      const bool idle = !invalidCommand && phase == READY && !deviceWifi.applying();
      const bool explore = strncmp(command, "EXPLORE ", 8) == 0;
      const int startFields = explore ? sscanf(command + 8, "%1d %3d%c", &nextCondition, &nextTrial, &trailing)
        : sscanf(command, "START %1d %3d %3d%c", &nextCondition, &nextTrial, &nextSampling, &trailing);
      if (!invalidCommand && strcmp(command, "CONFIG_GET") == 0) {
        reportConfig();
      } else if (!invalidCommand && strncmp(command, "CONFIG_SET ", 11) == 0) {
        if (phase != SAMPLING && phase != PURGE && saveConfig(command + 11)) { Serial.println("CONFIG_OK"); reportConfig(); }
        else Serial.println("CONFIG_REJECTED");
      } else if (!invalidCommand && phase == HOLD && strcmp(command, "PURGE") == 0) {
        startPurge(true);
        nextTick = millis();
      } else if (!invalidCommand && phase == READY && (strcmp(command, "HOLD 0") == 0 || strcmp(command, "HOLD 1") == 0)) {
        holdBeforePurge = command[5] == '1';
        Serial.printf("HOLD,%d\n", holdBeforePurge ? 1 : 0);
      } else if (!invalidCommand && phase == SAMPLING && exploring && strcmp(command, "STOP") == 0) {
        startPurge();
        nextTick = millis();
      } else if (!invalidCommand && strncmp(command, "WIFI_SET ", 9) == 0) {
        if (phase == READY && deviceWifi.configure(command + 9)) reportState();
        else Serial.println("WIFI_RESULT,REJECTED");
      } else if (!invalidCommand && phase == READY && !deviceWifi.applying() && strcmp(command, "CALIBRATE") == 0) {
        calibrate();
        nextTick = millis();
      } else if (idle && (explore ? startFields == 2 : startFields == 2 || startFields == 3) &&
          nextCondition >= 0 && nextCondition < CONDITION_COUNT && nextTrial >= 1 && nextTrial <= 999 &&
          nextSampling >= 10 && nextSampling <= 600) {
        condition = nextCondition;
        trial = nextTrial;
        exploring = explore;
        // Exploration stops on STOP; the cap keeps a forgotten run from pumping for hours.
        runSampling = explore ? EXPLORE_MAX_SECONDS : nextSampling;
        session++;
        elapsed = 0;
        purgeStart = 0;
        recentCount = 0;
        sampleStatus = "SEGAR";
        phase = SAMPLING;
        // Cut off independently of ADC reads and USB writes.
        pumpCutoff.once_ms(static_cast<uint32_t>(runSampling) * TICK_MS, pumpOff);
        digitalWrite(RELAY_PIN, HIGH);
        nextTick = millis();
      }
      memset(command, 0, sizeof(command));
      commandLength = 0;
      invalidCommand = false;
    } else if (!invalidCommand && commandLength < sizeof(command) - 1) {
      command[commandLength++] = ch;
    } else {
      invalidCommand = true;
    }
  }
}

void setup() {
  pinMode(RELAY_PIN, OUTPUT);
  pumpOff();
  Serial.begin(115200);
  loadConfig();
  deviceWifi.begin();
  Wire.begin(SDA_PIN, SCL_PIN);
  for (int i = 0; i < 2; i++) {
    if (!adc[i].begin(0x48 + i, &Wire)) { phase = ADC_ERROR; break; }
    adc[i].setGain(GAIN_TWOTHIRDS);
    adc[i].setDataRate(RATE_ADS1115_860SPS);
  }
  bootAt = nextTick = millis();
}

void loop() {
  readCommands();
  if (const char* result = deviceWifi.poll()) {
    reportState();
    Serial.printf("WIFI_RESULT,%s\n", result);
  }
  const auto now = millis();
  if (phase == WARMUP && now - bootAt >= WARMUP_MS) { calibrate(); }
  if (static_cast<int32_t>(millis() - nextTick) >= 0) {
    nextTick = millis() + TICK_MS;
    tick();
  }
  delay(1);
}
