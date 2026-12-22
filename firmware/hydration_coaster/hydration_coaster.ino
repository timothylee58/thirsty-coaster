#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <atomic>

// Fill these in locally. Use the backend laptop's LAN address, without a trailing slash.
const char WIFI_SSID[] = "IQOO13";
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

// Reserve the top eight rows for connectivity, including while drinking.
void drawConnection() {
  oled.fillRect(84, 0, 44, 8, SSD1306_BLACK);
  if (!online.load()) {
    oled.setCursor(85, 0);
    oled.print("offline");
    return;
  }
  oled.drawLine(115, 2, 118, 0, SSD1306_WHITE);
  oled.drawFastHLine(118, 0, 6, SSD1306_WHITE);
  oled.drawLine(123, 0, 126, 2, SSD1306_WHITE);
  oled.drawFastHLine(118, 3, 6, SSD1306_WHITE);
  oled.fillRect(120, 6, 2, 2, SSD1306_WHITE);
}

void showMessage(const char *message) {
  if (!oledReady) return;
  oled.clearDisplay();
  drawConnection();
  // Use the large font when the message fits on one line.
  int size = strlen(message) <= 10 ? 2 : 1;
  int width = strlen(message) * 6 * size;
  oled.setTextSize(size);
  oled.setCursor((128 - width) / 2, (64 - 8 * size) / 2);
  oled.print(message);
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
    if (cup != LIFTED) digitalWrite(BLUE_PIN, COMMON_ANODE ? HIGH : LOW);
  } else if (cup == SETTLING) {
    if (elapsed < 1000) return;

    int dropMl = weight_before - readWeightMl();
    char message[16];
    if (dropMl > 10) {
      queueSip(dropMl);
      snprintf(message, sizeof(message), "SIP +%d ml", dropMl);
    } else if (dropMl < -10) {
      strcpy(message, "REFILL");
    } else {
      cup = DOWN;
      return;
    }
    Serial.println(message);
    showMessage(message);
    cup = SHOW_RESULT;
    stateStarted = now;
  } else if (newPress) {
    // A new lift can also interrupt the previous result.
    weight_before = readWeightMl();
    cup = LIFTED;
    stateStarted = now;
    digitalWrite(BLUE_PIN, COMMON_ANODE ? LOW : HIGH);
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
  oled.clearDisplay();
  drawConnection();
  oled.setCursor(0, 10);
  oled.print("Water:    ");
  oled.print(weightMl);
  oled.print(" ml");
  oled.setCursor(0, 25);
  oled.print("Temp:     ");
  oled.print(tempText);
  oled.print(" C");
  oled.setCursor(0, 40);
  oled.print("Humidity: ");
  oled.print(humidityText);
  oled.print(" %");
  oled.setCursor(0, 55);
  oled.print("Button:   ");
  oled.print(button);
  oled.display();
}

void loop() {
  unsigned long now = millis();
  bool pressed = buttonPressed(now);
  static bool wasPressed = false;
  CupState previousCup = cup;
  updateCup(now, pressed && !wasPressed);  // Holding the button counts once.
  wasPressed = pressed;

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
