#pragma once

#include <Preferences.h>
#include <WiFi.h>

class DeviceWifi {
  struct Network { char ssid[33]; char password[64]; };
  static constexpr unsigned long timeoutMs = 15000;
  Network saved{}, candidate{};
  unsigned long attemptedAt = 0;

  static bool connected() { return WiFi.status() == WL_CONNECTED; }

  static int hexDigit(char ch) {
    if (ch >= '0' && ch <= '9') return ch - '0';
    return ch >= 'a' && ch <= 'f' ? ch - 'a' + 10 : -1;
  }

  static bool decode(const char* hex, size_t length, char* out, size_t capacity, bool asciiOnly) {
    if (length == 0 || length % 2 != 0 || length / 2 >= capacity) return false;
    for (size_t i = 0; i < length; i += 2) {
      const int hi = hexDigit(hex[i]), lo = hexDigit(hex[i+1]);
      if (hi < 0 || lo < 0) return false;
      const int byte = 16 * hi + lo;
      if (byte < 32 || byte == 127 || (asciiOnly && byte > 126)) return false;
      out[i/2] = static_cast<char>(byte);
    }
    out[length/2] = '\0';
    return true;
  }

  static void connect(const Network& network) {
    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, false);
    WiFi.setMinSecurity(network.password[0] ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN);
    WiFi.begin(network.ssid, network.password[0] ? network.password : nullptr);
  }

public:
  void begin() {
    WiFi.persistent(false);
    Preferences prefs;
    if (prefs.begin("roonose-wifi", true)) {
      if (prefs.getBytesLength("network") == sizeof(saved)) prefs.getBytes("network", &saved, sizeof(saved));
      prefs.end();
    }
    if (saved.ssid[0]) connect(saved);
  }

  bool applying() const { return candidate.ssid[0] != '\0'; }

  const char* state() const {
    if (applying()) return "CONNECTING";
    if (saved.ssid[0] == '\0') return "UNSET";
    return connected() ? "CONNECTED" : "OFFLINE";
  }

  bool configure(const char* fields) {
    if (applying()) return false;
    const char* space = strchr(fields, ' ');
    if (!space) return false;
    Network next{};
    if (!decode(fields, space - fields, next.ssid, sizeof(next.ssid), false)) return false;
    const char* pass = space + 1;
    if (strcmp(pass, "-") != 0 && (strlen(pass) < 16 || !decode(pass, strlen(pass), next.password, sizeof(next.password), true))) return false;
    candidate = next;
    WiFi.setAutoReconnect(false);
    connect(candidate);
    attemptedAt = millis();
    return true;
  }

  const char* poll() {
    if (!applying()) return nullptr;
    const char* result = nullptr;
    // Allow the disconnect event for the previous network to settle first.
    if (millis() - attemptedAt >= 250 && connected() && WiFi.SSID() == candidate.ssid) {
      Preferences prefs;
      const bool stored = prefs.begin("roonose-wifi") && prefs.putBytes("network", &candidate, sizeof(candidate)) == sizeof(candidate);
      prefs.end();
      if (stored) saved = candidate;
      result = stored ? "SAVED" : "SAVE_ERROR";
    } else if (millis() - attemptedAt >= timeoutMs) {
      result = "FAILED";
    }
    if (!result) return nullptr;
    candidate = {};
    WiFi.setAutoReconnect(true);
    if (strcmp(result, "SAVED") != 0) {
      if (saved.ssid[0]) connect(saved);
      else WiFi.mode(WIFI_OFF);
    }
    return result;
  }
};
