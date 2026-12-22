#pragma once

// Only the background task uses WiFi and HTTP. The cup loop never waits for it.
struct Readings {
  int weight;
  float temperature;
  float humidity;
  bool lifted;
};

static QueueHandle_t sips = nullptr;
static QueueHandle_t readings = nullptr;
struct HydrationStatus {
  int intake;
  int goal;
  bool remind;
  unsigned int confirmedSips;
};
static QueueHandle_t statuses = nullptr;
// Each task owns one counter. A status from before a sip must not restart the alarm.
static unsigned int queuedSips = 0;
static unsigned int confirmedSips = 0;
static std::atomic<bool> online{false};

void queueSip(int amount) {
  if (!sips) return;
  if (xQueueSend(sips, &amount, 0) == pdTRUE) {
    ++queuedSips;
  } else {
    Serial.println("Offline queue full. This sip was not saved for upload.");
  }
}

void queueReadings(int weight, float temperature, float humidity, bool lifted) {
  // Only the latest sensor snapshot is useful after reconnecting.
  Readings sample = {weight, temperature, humidity, lifted};
  if (readings) xQueueOverwrite(readings, &sample);
}

// A missing request body means GET. Both POST endpoints return {"ok":true}.
bool request(const char *path, JsonDocument *body = nullptr) {
  HTTPClient http;
  http.setConnectTimeout(1000);
  http.setTimeout(1000);
  if (!http.begin(String(BACKEND_URL) + path)) return false;

  int code;
  if (body) {
    String json;
    serializeJson(*body, json);
    http.addHeader("Content-Type", "application/json");
    code = http.POST(json);
  } else {
    code = http.GET();
  }

  JsonDocument response;
  bool ok = code == 200 && !deserializeJson(response, http.getString());
  http.end();
  if (body) {
    ok = ok && response["ok"] == true;
  } else {
    ok = ok && response["remind"].is<bool>() &&
         response["intake_ml"].is<int>() && response["goal_ml"].is<int>() &&
         response["goal_ml"].as<int>() > 0 && response["intake_ml"].as<int>() >= 0;
    if (ok) {
      HydrationStatus status = {response["intake_ml"].as<int>(), response["goal_ml"].as<int>(),
                                response["remind"].as<bool>(), confirmedSips};
      xQueueOverwrite(statuses, &status);
      Serial.printf("Status: %d/%d ml, remind=%s\n", response["intake_ml"].as<int>(),
                    response["goal_ml"].as<int>(), response["remind"].as<bool>() ? "yes" : "no");
    }
  }
  if (!ok) Serial.printf("%s failed (HTTP %d). Will retry.\n", path, code);
  return ok;
}

void networkTask(void *) {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long lastConnect = millis();
  unsigned long failedAt = 0;
  bool retrySip = false;
  bool pollOk = false;

  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(50));
    if (WiFi.status() != WL_CONNECTED) {
      online.store(false);
      pollOk = false;
      if (millis() - lastConnect >= 10000) {
        lastConnect = millis();
        WiFi.reconnect();
      }
      continue;
    }

    // Keep the oldest sip until the server confirms it.
    int amount;
    if ((!retrySip || millis() - failedAt >= 5000) &&
        xQueuePeek(sips, &amount, 0) == pdTRUE) {
      JsonDocument sip;
      sip["amount_ml"] = amount;
      retrySip = !request("/api/sip", &sip);
      if (retrySip) {
        failedAt = millis();
        online.store(false);
      } else {
        xQueueReceive(sips, &amount, 0);
        ++confirmedSips;
      }
    }

    Readings sample;
    if (xQueueReceive(readings, &sample, 0) == pdTRUE) {
      // The backend requires numbers, so skip invalid DHT readings.
      bool sent = true;
      if (isfinite(sample.temperature) && isfinite(sample.humidity)) {
        JsonDocument data;
        data["weight_ml"] = sample.weight;
        data["temp_c"] = sample.temperature;
        data["humidity"] = sample.humidity;
        data["lifted"] = sample.lifted;
        sent = request("/api/telemetry", &data);
      }
      pollOk = request("/api/status") && sent;
    }
    online.store(pollOk && !retrySip && WiFi.status() == WL_CONNECTED);
  }
}

void startNetwork() {
  if (!WIFI_SSID[0]) {
    Serial.println("WiFi not configured. Running offline.");
    return;
  }
  sips = xQueueCreate(128, sizeof(int));
  readings = xQueueCreate(1, sizeof(Readings));
  statuses = xQueueCreate(1, sizeof(HydrationStatus));
  if (!sips || !readings || !statuses ||
      xTaskCreate(networkTask, "network", 10240, nullptr, 1, nullptr) != pdPASS) {
    if (sips) vQueueDelete(sips);
    if (readings) vQueueDelete(readings);
    if (statuses) vQueueDelete(statuses);
    sips = readings = statuses = nullptr;
    Serial.println("Could not start network task. Running offline.");
  }
}
