#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>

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

void reportReadings(bool pressed) {
  int weightMl = map(analogRead(POT_PIN), 0, 4095, 0, 500);
  const char *button = pressed ? "pressed" : "released";
  // Show N/A while the DHT warms up or if a read fails.
  String tempText = isnan(tempC) ? String("N/A") : String(tempC, 1);
  String humidityText = isnan(humidity) ? String("N/A") : String(humidity, 1);
  Serial.printf("weight_ml=%d temp_c=%s humidity=%s button=%s\n",
                weightMl, tempText.c_str(), humidityText.c_str(), button);

  if (!oledReady) return;
  oled.clearDisplay();
  oled.setCursor(0, 4);
  oled.print("Water:    ");
  oled.print(weightMl);
  oled.print(" ml");
  oled.setCursor(0, 20);
  oled.print("Temp:     ");
  oled.print(tempText);
  oled.print(" C");
  oled.setCursor(0, 36);
  oled.print("Humidity: ");
  oled.print(humidityText);
  oled.print(" %");
  oled.setCursor(0, 52);
  oled.print("Button:   ");
  oled.print(button);
  oled.display();
}

void loop() {
  unsigned long now = millis();
  bool pressed = buttonPressed(now);

  // The DHT11 updates more slowly than the display.
  if (now - lastDht >= 2000) {
    lastDht = now;
    tempC = dht.readTemperature();
    humidity = dht.readHumidity();
  }
  if (now - lastReport >= 500) {
    lastReport = now;
    reportReadings(pressed);
  }
}
