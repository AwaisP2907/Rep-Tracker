// ═══════════════════════════════════════════════════════════════════════
// ESP32 Rep Tracker — Phase 2 (MPU-6050 + BLE + RGB LED + Button)
// ═══════════════════════════════════════════════════════════════════════
//
// WIRING:
//   ESP32 3.3V   → MPU-6050 VCC
//   ESP32 GND    → MPU-6050 GND
//   ESP32 GPIO21 → MPU-6050 SDA
//   ESP32 GPIO22 → MPU-6050 SCL
//   GPIO 12      → resistor → RGB LED Red
//   GPIO 27      → resistor → RGB LED Green
//   GPIO 25      → resistor → RGB LED Blue
//   RGB LED common cathode → GND
//   GPIO 13      → Button leg 1 (INPUT_PULLUP)
//   Button leg 2 → GND
//
// BLE UUIDs (Nordic UART Service):
//   Service:          6E400001-B5A3-F393-E0A9-E50E24DCCA9E
//   REP characteristic:   6E400003-B5A3-F393-E0A9-E50E24DCCA9E  (notify)
//   IMU characteristic:   6E400004-B5A3-F393-E0A9-E50E24DCCA9E  (notify)
//
// BUTTON BEHAVIOUR:
//   Press once → 2-second yellow countdown → GREEN, set active
//   Press again → set ends → RED, idle
//
// LED COLOURS:
//   RED    = idle / waiting for button
//   YELLOW = 2-second countdown after button press
//   GREEN  = active set, rep detection running
//
// ═══════════════════════════════════════════════════════════════════════

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// ── Pin assignments ───────────────────────────────────────────────────
#define SDA_PIN    22
#define SCL_PIN    21
#define LED_R      12
#define LED_G      27
#define LED_B      25
#define BUTTON_PIN 13

// ── MPU-6050 ──────────────────────────────────────────────────────────
#define MPU_ADDR      0x68
#define PWR_MGMT_1    0x6B
#define GYRO_CONFIG   0x1B
#define GYRO_XOUT_H   0x43
#define GYRO_SCALE    65.5f

// ── Timing ────────────────────────────────────────────────────────────
#define SAMPLE_INTERVAL_MS   10
#define CALIBRATION_SAMPLES  500
#define STARTUP_BUFFER_MS    2000
#define COUNTDOWN_MS         2000

// ── BLE UUIDs ─────────────────────────────────────────────────────────
#define SERVICE_UUID    "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define REP_CHAR_UUID   "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"
#define IMU_CHAR_UUID   "6E400004-B5A3-F393-E0A9-E50E24DCCA9E"

// ── BLE globals ───────────────────────────────────────────────────────
BLEServer*         bleServer       = nullptr;
BLECharacteristic* repChar         = nullptr;
BLECharacteristic* imuChar         = nullptr;
bool               deviceConnected = false;

// ── Exercise config ───────────────────────────────────────────────────
struct ExerciseConfig {
  char     key[12];
  char     name[20];
  uint8_t  axis;
  float    threshHigh;
  float    threshLow;
  uint16_t debounceMs;
  uint16_t grinderMs;
  float    grinderMin;
};

#define EXERCISE_COUNT 6

const ExerciseConfig EXERCISES[EXERCISE_COUNT] = {
  { "BENCH",    "Bench Press",     1, 26.6f,  6.6f,  400, 626,  4.4f  },
  { "CURL", "Bicep Curl", 2, 100.5f, 25.0f, 1000, 1500, 25.0f },
  { "LATERAL",  "Lateral Raise",   2, 63.6f,  15.9f, 400, 1359, 10.6f },
  { "OVERHEAD", "Overhead Press",  0, 42.0f,  10.5f, 400, 689,  7.0f  },
  { "ROW",      "Cable Row",       0, 25.9f,  6.5f,  400, 952,  4.3f  },
  { "TRICEP",   "Tricep Pushdown", 0, 49.0f,  12.2f, 400, 1170, 8.2f  },
};

// ── Global state ──────────────────────────────────────────────────────
int8_t  activeEx     = 1;  // 0=BENCH, 1=CURL, 2=LATERAL, 3=OVERHEAD, 4=ROW, 5=TRICEP
float   gx = 0, gy = 0, gz = 0;
float   gxOff = 0, gyOff = 0, gzOff = 0;

enum RepState { WAITING, IN_MOTION, COOLDOWN };
RepState repState = WAITING;

int           repCount      = 0;
float         peakThisRep   = 0;
unsigned long motionStartMs = 0;
unsigned long lastRepMs     = 0;
unsigned long lastSampleMs  = 0;
unsigned long readyMs       = 0;

// ── Button state ──────────────────────────────────────────────────────
bool setActive       = false;
bool lastButtonState = HIGH;

// ── Forward declarations ──────────────────────────────────────────────
void initMPU();
void calibrateGyro();
void readGyro();
float getAxisValue(uint8_t axis);
void runRepDetection();
void initBLE();
void sendRepEvent(int count, float peak, uint8_t axis, unsigned long dur, const char* type);
void sendIMUData();
void setLED(bool r, bool g, bool b);
void ledRed();
void ledYellow();
void ledGreen();
void ledOff();

// ═══════════════════════════════════════════════════════════════════════
// LED HELPERS
// ═══════════════════════════════════════════════════════════════════════
void setLED(bool r, bool g, bool b) {
  digitalWrite(LED_R, r ? HIGH : LOW);
  digitalWrite(LED_G, g ? HIGH : LOW);
  digitalWrite(LED_B, b ? HIGH : LOW);
}
void ledRed()    { setLED(true,  false, false); }
void ledYellow() { setLED(true,  true,  false); }
void ledGreen()  { setLED(false, true,  false); }
void ledOff()    { setLED(false, false, false); }

// ═══════════════════════════════════════════════════════════════════════
// BLE CALLBACKS
// ═══════════════════════════════════════════════════════════════════════
class RepTrackerServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    deviceConnected = true;
    Serial.println("STATUS:BLE client connected");
  }

  void onDisconnect(BLEServer* server) override {
    deviceConnected = false;
    if (setActive) {
      setActive = false;
      repState  = WAITING;
      ledRed();
      Serial.println("STATUS:Set ended — BLE disconnected");
    }
    Serial.println("STATUS:BLE client disconnected — restarting advertising");
    BLEDevice::startAdvertising();  // ← re-advertise after every disconnect
  }
};

// ═══════════════════════════════════════════════════════════════════════
// SETUP
// ═══════════════════════════════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  Wire.begin(SDA_PIN, SCL_PIN);

  pinMode(LED_R, OUTPUT);
  pinMode(LED_G, OUTPUT);
  pinMode(LED_B, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);

  ledRed();  // idle on boot

  Serial.println("STATUS:Booting");
  initMPU();
  initBLE();
  calibrateGyro();

  readyMs = millis() + STARTUP_BUFFER_MS;

  Serial.print("STATUS:Ready,EX:");
  Serial.println(EXERCISES[activeEx].name);
}

// ═══════════════════════════════════════════════════════════════════════
// MAIN LOOP
// ═══════════════════════════════════════════════════════════════════════
void loop() {
  unsigned long now = millis();

  // ── Button: detect falling edge (press) ─────────────────────────────
  bool currentButtonState = digitalRead(BUTTON_PIN);

  if (lastButtonState == HIGH && currentButtonState == LOW) {
    if (!setActive) {
      // Start countdown
      Serial.println("STATUS:Countdown started");
      ledYellow();
      delay(COUNTDOWN_MS);

      setActive = true;
      repCount  = 0;
      repState  = WAITING;
      readyMs   = millis() + STARTUP_BUFFER_MS;
      ledGreen();
      Serial.println("STATUS:Set started");
    } else {
      // End set
      setActive = false;
      repState  = WAITING;
      ledRed();
      Serial.print("STATUS:Set ended,REPS:");
      Serial.println(repCount);
    }
  }

  lastButtonState = currentButtonState;

  // ── IMU sampling ────────────────────────────────────────────────────
  if (now - lastSampleMs >= SAMPLE_INTERVAL_MS) {
    lastSampleMs = now;

    readGyro();

    if (setActive) {
      runRepDetection();
    }

    // Always stream raw IMU over Serial and BLE
    Serial.print("RAW:GX:");
    Serial.print(gx, 1);
    Serial.print(",GY:");
    Serial.print(gy, 1);
    Serial.print(",GZ:");
    Serial.print(gz, 1);
    Serial.print(",T:");
    Serial.println(now);

    if (deviceConnected) {
      sendIMUData();
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════
// BLE INIT
// ═══════════════════════════════════════════════════════════════════════
void initBLE() {
  BLEDevice::init("RepTracker");

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new RepTrackerServerCallbacks());

  BLEService* service = bleServer->createService(SERVICE_UUID);

  repChar = service->createCharacteristic(REP_CHAR_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  repChar->addDescriptor(new BLE2902());

  imuChar = service->createCharacteristic(IMU_CHAR_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  imuChar->addDescriptor(new BLE2902());

  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  BLEDevice::startAdvertising();

  Serial.println("STATUS:BLE advertising as 'RepTracker'");
}

// ═══════════════════════════════════════════════════════════════════════
// BLE SEND
// ═══════════════════════════════════════════════════════════════════════
void sendRepEvent(int count, float peak, uint8_t axis, unsigned long dur, const char* type) {
  char buf[64];
  snprintf(buf, sizeof(buf), "REP:%d,PEAK:%.1f,AXIS:%c,DUR:%lu,TYPE:%s",
    count, peak,
    axis == 0 ? 'X' : axis == 1 ? 'Y' : 'Z',
    dur, type
  );
  repChar->setValue((uint8_t*)buf, strlen(buf));
  repChar->notify();
}

void sendIMUData() {
  char buf[48];
  snprintf(buf, sizeof(buf), "GX:%.1f,GY:%.1f,GZ:%.1f", gx, gy, gz);
  imuChar->setValue((uint8_t*)buf, strlen(buf));
  imuChar->notify();
}

// ═══════════════════════════════════════════════════════════════════════
// MPU-6050
// ═══════════════════════════════════════════════════════════════════════
void initMPU() {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(PWR_MGMT_1);
  Wire.write(0x00);
  Wire.endTransmission(true);

  Wire.beginTransmission(MPU_ADDR);
  Wire.write(GYRO_CONFIG);
  Wire.write(0x08);  // ±500 °/s range
  Wire.endTransmission(true);

  delay(150);

  Wire.beginTransmission(MPU_ADDR);
  if (Wire.endTransmission() != 0) {
    Serial.println("ERROR:MPU6050 not found — check wiring. Halting.");
    ledOff();
    while (1);
  }
  Serial.println("STATUS:MPU6050 OK");
}

// Every MPU-6050 chip reads a small nonzero value at rest, and the exact
// amount varies from chip to chip. Averaging 500 still samples finds that
// resting offset so it can be subtracted from every later reading. Without
// this, thresholds tuned on one sensor would not carry over to another.
void calibrateGyro() {
  Serial.println("STATUS:Calibrating — hold sensor completely still...");
  delay(500);

  float sumX = 0, sumY = 0, sumZ = 0;

  for (int i = 0; i < CALIBRATION_SAMPLES; i++) {
    Wire.beginTransmission(MPU_ADDR);
    Wire.write(GYRO_XOUT_H);
    Wire.endTransmission(false);
    Wire.requestFrom(MPU_ADDR, 6, true);

    sumX += (int16_t)((Wire.read() << 8) | Wire.read());
    sumY += (int16_t)((Wire.read() << 8) | Wire.read());
    sumZ += (int16_t)((Wire.read() << 8) | Wire.read());
    delay(3);
  }

  gxOff = (sumX / CALIBRATION_SAMPLES) / GYRO_SCALE;
  gyOff = (sumY / CALIBRATION_SAMPLES) / GYRO_SCALE;
  gzOff = (sumZ / CALIBRATION_SAMPLES) / GYRO_SCALE;

  Serial.print("STATUS:Cal done | offsets GX:");
  Serial.print(gxOff, 3);
  Serial.print(" GY:");
  Serial.print(gyOff, 3);
  Serial.print(" GZ:");
  Serial.println(gzOff, 3);
}

void readGyro() {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(GYRO_XOUT_H);
  Wire.endTransmission(false);
  Wire.requestFrom(MPU_ADDR, 6, true);

  gx = ((int16_t)((Wire.read() << 8) | Wire.read()) / GYRO_SCALE) - gxOff;
  gy = ((int16_t)((Wire.read() << 8) | Wire.read()) / GYRO_SCALE) - gyOff;
  gz = ((int16_t)((Wire.read() << 8) | Wire.read()) / GYRO_SCALE) - gzOff;
}

float getAxisValue(uint8_t axis) {
  if (axis == 0) return gx;
  if (axis == 1) return gy;
  return gz;
}

// ═══════════════════════════════════════════════════════════════════════
// REP DETECTION STATE MACHINE
// ═══════════════════════════════════════════════════════════════════════
void runRepDetection() {
  if (activeEx < 0) return;

  unsigned long now = millis();
  if (now < readyMs) return;

  const ExerciseConfig& ex = EXERCISES[activeEx];
  float axisVal = fabs(getAxisValue(ex.axis));

  switch (repState) {

    // Two thresholds instead of one. If a rep only had to cross a single
    // value, noise sitting right at that value would flicker the state
    // back and forth and count one rep as several. Requiring the signal
    // to climb above threshHigh to start, then drop below the lower
    // threshLow to finish, gives it room to settle without flickering.
    case WAITING:
      if (axisVal > ex.threshHigh) {
        repState      = IN_MOTION;
        peakThisRep   = axisVal;
        motionStartMs = now;
      }
      break;

    case IN_MOTION: {
      if (axisVal > peakThisRep) peakThisRep = axisVal;

      unsigned long elapsed = now - motionStartMs;
      // normalRepDone: a clean rep, signal dropped back below threshLow.
      // grinderRepDone: a slow, labored rep near failure that never drops
      // cleanly below threshLow. Without this path those reps would never
      // finish and the count would stall on the last rep of a hard set.
      bool normalRepDone  = (axisVal < ex.threshLow)  && (now - lastRepMs >= ex.debounceMs);
      bool grinderRepDone = (axisVal > ex.grinderMin) && (elapsed >= ex.grinderMs) && (now - lastRepMs >= ex.debounceMs);

      if (normalRepDone || grinderRepDone) {
        repCount++;
        lastRepMs = now;

        const char* repType = grinderRepDone ? "GRINDER" : "NORMAL";

        Serial.print("REP:");
        Serial.print(repCount);
        Serial.print(",PEAK:");
        Serial.print(peakThisRep, 1);
        Serial.print(",AXIS:");
        Serial.print(ex.axis == 0 ? "X" : ex.axis == 1 ? "Y" : "Z");
        Serial.print(",DUR:");
        Serial.print(elapsed);
        Serial.print(",TYPE:");
        Serial.println(repType);

        if (deviceConnected) {
          sendRepEvent(repCount, peakThisRep, ex.axis, elapsed, repType);
        }

        repState = COOLDOWN;

      } else if (axisVal < ex.grinderMin && elapsed > 300 && peakThisRep < ex.threshHigh) {
        // Motion died without crossing threshold. Treated as a false
        // start, not a rep, and reset back to WAITING.
        repState = WAITING;
      }
      break;
    }

    // Blocks a new rep from being counted for debounceMs after the last
    // one finished. The hand settling or a cable rebounding after a real
    // rep can look like a second small motion. Without this cooldown that
    // wobble would get counted as an extra rep.
    case COOLDOWN:
      if (now - lastRepMs >= ex.debounceMs) {
        repState = WAITING;
      }
      break;
  }
}
