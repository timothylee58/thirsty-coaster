#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <atomic>

// Fill these in locally. Use the backend laptop's LAN address, without a trailing slash.
const char WIFI_SSID[] = "iQOO 13";
const char WIFI_PASS[] = "aaa12345";
const char BACKEND_URL[] = "http://10.131.89.120:5000";

#include "CoasterNetwork.h"

// ESP32 Dev Module wiring
const int POT_PIN = 34;
const int BUTTON_PIN = 27;
const int DHT_PIN = 4;
const int SDA_PIN = 21;
const int SCL_PIN = 22;
const int RED_PIN = 25;
const int GREEN_PIN = 26;
const int BLUE_PIN = 32;
const int BUZZER_PIN = 33;
const bool COMMON_ANODE = false;  // Set true if the RGB common pin goes to 3.3 V.

DHT dht(DHT_PIN, DHT11);
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
bool oledReady = false;
float tempC = NAN;
float humidity = NAN;
unsigned long lastDht = 0;
unsigned long lastReport = 0;

enum CupState { DOWN, LIFTED, SETTLING, SHOW_RESULT };
CupState cup = DOWN;
unsigned long stateStarted = 0;
int weight_before = 0;
HydrationStatus hydration = {};

void setColor(int red, int green, int blue) {
  analogWrite(RED_PIN, COMMON_ANODE ? 255 - red : red);
  analogWrite(GREEN_PIN, COMMON_ANODE ? 255 - green : green);
  analogWrite(BLUE_PIN, COMMON_ANODE ? 255 - blue : blue);
}

void updateReminder(unsigned long now) {
  static bool active = false;
  static unsigned long cycleStart = 0;
  static unsigned long lastFrame = 0;
  static CupState lastCup = DOWN;
  if (active == hydration.remind && cup == lastCup && now - lastFrame < 20) return;
  lastFrame = now;
  lastCup = cup;

  if (!active || now - cycleStart >= 10000) cycleStart = now;
  active = hydration.remind;
  unsigned long phase = now - cycleStart;
  // Two short beeps, with a quiet gap. Never delay button handling.
  bool beep = active && (phase < 130 || (phase >= 270 && phase < 400));
  digitalWrite(BUZZER_PIN, beep ? HIGH : LOW);
  if (cup == LIFTED) {
    setColor(0, 0, 255);
  } else if (active) {
    // Fade up and down once every two seconds.
    int step = phase % 2000;
    int brightness = map(abs(step - 1000), 0, 1000, 8, 255);
    setColor(brightness, 0, 0);
  } else {
    setColor(0, 40, 0);
  }
}

void bootSignal() {
  const int off = COMMON_ANODE ? HIGH : LOW;
  pinMode(RED_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(BLUE_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(RED_PIN, off);
  digitalWrite(BLUE_PIN, off);
  digitalWrite(GREEN_PIN, COMMON_ANODE ? LOW : HIGH);
  digitalWrite(BUZZER_PIN, HIGH);
  delay(150);
  digitalWrite(BUZZER_PIN, LOW);
  digitalWrite(GREEN_PIN, off);
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);  // 12 bits gives readings from 0 to 4095.
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  bootSignal();
  dht.begin();

  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.beginTransmission(0x3C);
  oledReady = Wire.endTransmission() == 0 &&
              oled.begin(SSD1306_SWITCHCAPVCC, 0x3C, false, false);
  if (oledReady) {
    oled.setTextSize(1);
    oled.setTextColor(SSD1306_WHITE);
  } else {
    Serial.println("OLED unavailable at 0x3C. Continuing on Serial.");
  }
  startNetwork();
}

// Accept a new button state only after it stays steady for 200 ms.
bool buttonPressed(unsigned long now) {
  static bool previous = false;
  static bool stable = false;
  static unsigned long changedAt = 0;
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed != previous) {
    previous = pressed;
    changedAt = now;
  }
  if (now - changedAt >= 200) {
    stable = pressed;
  }
  return stable;
}

int readWeightMl() {
  return map(analogRead(POT_PIN), 0, 4095, 0, 500);
}

// Bottom right, leaving the left side free for temperature.
void drawConnection() {
  oled.fillRect(84, 48, 44, 16, SSD1306_BLACK);
  if (!online.load()) {
    oled.setTextSize(1, 2);
    oled.setCursor(85, 48);
    oled.print("offline");
    return;
  }
  for (int i = 0; i < 2; ++i) {
    int y = 48 + i * 5;
    oled.fillRect(111 + i * 2, y, 10 - i * 4, 2, SSD1306_WHITE);
    oled.drawLine(107 + i * 2, y + 3, 111 + i * 2, y + 1, SSD1306_WHITE);
    oled.drawLine(120 - i * 2, y + 1, 124 - i * 2, y + 3, SSD1306_WHITE);
  }
  oled.fillCircle(116, 60, 2, SSD1306_WHITE);
}

// Tighten the spacing so even "Drinking..." fits at double size.
void largeText(const String &text, int left, int top, int heightScale) {
  int count = text.length();
  int spacing = min(12, (128 - left) / count);
  int scale = spacing >= 11 ? 2 : 1;
  int x = left + (128 - left - spacing * count) / 2;
  for (int i = 0; i < count; ++i) {
    oled.drawChar(x, top, text[i], SSD1306_WHITE, SSD1306_WHITE, scale, heightScale);
    x += spacing;
  }
}

void drawDashboard(const String &tempText) {
  oled.clearDisplay();
  oled.fillTriangle(8, 1, 1, 14, 15, 14, SSD1306_WHITE);
  oled.fillCircle(8, 14, 7, SSD1306_WHITE);
  oled.fillCircle(5, 16, 1, SSD1306_BLACK);

  String totals = "--/--";
  int filled = 0;
  if (hydration.goal > 0) {
    totals = String(hydration.intake) + "/" + String(hydration.goal);
    filled = 124L * min(hydration.intake, hydration.goal) / hydration.goal;
  }
  largeText(totals, 18, 1, 3);
  oled.drawRoundRect(0, 28, 128, 13, 4, SSD1306_WHITE);
  if (filled > 0) oled.fillRect(2, 30, filled, 9, SSD1306_WHITE);
  oled.setTextSize(2);
  oled.setCursor(0, 48);
  oled.print(tempText);
  if (!isnan(tempC)) oled.print("C");
  drawConnection();
  oled.display();
}

void showMessage(const char *message) {
  if (!oledReady) return;
  oled.clearDisplay();
  drawConnection();
  largeText(message, 0, 21, 3);
  oled.display();
  oled.setTextSize(1);
}

void updateCup(unsigned long now, bool newPress) {
  unsigned long elapsed = now - stateStarted;
  if (cup == LIFTED) {
    if (elapsed > 120000) {
      cup = DOWN;  // Discard the old reading without logging a sip.
    } else if (newPress) {
      cup = SETTLING;
      stateStarted = now;
      showMessage("Settling...");
    }
  } else if (cup == SETTLING) {
    if (elapsed < 1000) return;

    int dropMl = weight_before - readWeightMl();
    char message[16];
    if (dropMl > 10) {
      hydration.remind = false;
      digitalWrite(BUZZER_PIN, LOW);
      queueSip(dropMl);
      Serial.print("SIP ");
      snprintf(message, sizeof(message), "+%d ml", dropMl);
    } else if (dropMl < -10) {
      strcpy(message, "Refill");
    } else {
      cup = DOWN;
      return;
    }
    Serial.println(dropMl > 10 ? message : "REFILL");
    showMessage(message);
    cup = SHOW_RESULT;
    stateStarted = now;
  } else if (newPress) {
    // A new lift can also interrupt the previous result.
    weight_before = readWeightMl();
    cup = LIFTED;
    stateStarted = now;
    showMessage("Drinking...");
  } else if (cup == SHOW_RESULT && elapsed >= 2000) {
    cup = DOWN;
  }
}

void reportReadings(bool pressed, bool printSerial) {
  int weightMl = readWeightMl();
  const char *button = pressed ? "pressed" : "released";
  // Show N/A while the DHT warms up or if a read fails.
  String tempText = isnan(tempC) ? String("N/A") : String(tempC, 1);
  String humidityText = isnan(humidity) ? String("N/A") : String(humidity, 1);
  if (printSerial) {
    Serial.printf("weight_ml=%d temp_c=%s humidity=%s button=%s\n",
                  weightMl, tempText.c_str(), humidityText.c_str(), button);
  }

  if (!oledReady) return;
  if (cup != DOWN) {
    drawConnection();
    oled.display();
    return;
  }
  drawDashboard(tempText);
}

void loop() {
  unsigned long now = millis();
  bool pressed = buttonPressed(now);
  HydrationStatus latest;
  if (statuses && xQueueReceive(statuses, &latest, 0) == pdTRUE &&
      latest.confirmedSips == queuedSips) {
    hydration = latest;
  }
  static bool wasPressed = false;
  CupState previousCup = cup;
  updateCup(now, pressed && !wasPressed);  // Holding the button counts once.
  wasPressed = pressed;
  updateReminder(now);

  // The DHT11 updates more slowly than the display.
  if (now - lastDht >= 2000) {
    lastDht = now;
    tempC = dht.readTemperature();
    humidity = dht.readHumidity();
  }
  bool reportDue = now - lastReport >= 500;
  static unsigned long lastTelemetry = 0;
  if (millis() - lastTelemetry >= 5000) {
    lastTelemetry = millis();
    queueReadings(readWeightMl(), tempC, humidity, cup == LIFTED);
  }
  bool restoreDisplay = previousCup != DOWN && cup == DOWN;
  if (reportDue || restoreDisplay) {
    if (reportDue) lastReport = now;
    reportReadings(pressed, reportDue);
  }
}
