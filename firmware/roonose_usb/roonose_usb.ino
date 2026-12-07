#include <Wire.h>
#include <Adafruit_ADS1X15.h>
#include <Ticker.h>
#include "device_wifi.h"

// RoNose PCB V1.0, ESP32-C3 Super Mini. USB CDC On Boot must be enabled.
constexpr int SDA_PIN = 6, SCL_PIN = 7, RELAY_PIN = 10;
constexpr unsigned long WARMUP_MS = 60000, TICK_MS = 1000;
constexpr int SAMPLING_SECONDS = 60, SESSION_SECONDS = 120;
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
float baseline[6], values[6];
enum Phase { WARMUP, CALIBRATING, READY, SAMPLING, PURGE, ADC_ERROR };
Phase phase = WARMUP;
unsigned long bootAt, nextTick;
int session = 0, elapsed = 0, condition = 0, trial = 1;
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
    default: return "GALAT_ADC";
  }
}

void pumpOff() { digitalWrite(RELAY_PIN, LOW); }

void reportState() {
  Serial.printf("RONOSE_USB_V4,%s,%s,%s\n", nameOf(phase),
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
  phase = READY;
}

const char* classification() {
  int raised = 0;
  for (int i = 0; i < 6; i++) if (values[i] / baseline[i] > 1.15f) raised++;
  if (raised >= 3) return "BERJAMUR";
  return values[1] / baseline[1] > 1.15f ? "WASPADA" : "SEGAR";
}

void printValues() {
  for (float value : values) Serial.printf(",%ld", constrain(lroundf(value), 0L, 6144L));
}

void tick() {
  if (phase == SAMPLING && elapsed >= SAMPLING_SECONDS) {
    pumpOff();
    pumpCutoff.detach();
    phase = PURGE;
  } else if (phase == PURGE && elapsed >= SESSION_SECONDS) {
    phase = READY;
  }
  reportState();
  if (phase == WARMUP || phase == ADC_ERROR) return;
  readSensors();
  if (phase == READY) {
    Serial.print("LIVE");
    printValues();
    Serial.println();
    return;
  }
  Serial.printf("CSV,%d,%s,%d,%d,%s", session, CONDITIONS[condition], trial, elapsed, nameOf(phase));
  printValues();
  Serial.printf(",%s\n", classification());
  elapsed++;
}

void readCommands() {
  for (size_t read = 0; read < sizeof(command) && Serial.available(); read++) {
    const char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      command[commandLength] = '\0';
      int nextCondition, nextTrial;
      char trailing;
      if (!invalidCommand && strncmp(command, "WIFI_SET ", 9) == 0) {
        if (phase == READY && deviceWifi.configure(command + 9)) reportState();
        else Serial.println("WIFI_RESULT,REJECTED");
      } else if (!invalidCommand && phase == READY && !deviceWifi.applying() && strcmp(command, "CALIBRATE") == 0) {
        calibrate();
        nextTick = millis();
      } else if (!invalidCommand && phase == READY && !deviceWifi.applying() &&
          sscanf(command, "START %1d %3d%c", &nextCondition, &nextTrial, &trailing) == 2 &&
          nextCondition >= 0 && nextCondition < CONDITION_COUNT && nextTrial >= 1 && nextTrial <= 999) {
        condition = nextCondition;
        trial = nextTrial;
        session++;
        elapsed = 0;
        phase = SAMPLING;
        // Cut off independently of ADC reads and USB writes.
        pumpCutoff.once_ms(SAMPLING_SECONDS * TICK_MS, pumpOff);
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
