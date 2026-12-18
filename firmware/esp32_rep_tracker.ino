// ESP32 Rep Tracker, Phase 2 (MPU-6050, BLE, RGB LED, and button)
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
// REP DETECTION:
//   The sensor can be strapped on in any orientation. For each set the
//   firmware finds the axis the wrist rotates about most (the principal
//   axis of the gyro data), projects the gyro vector onto it, and counts
//   reps on that one signal. bridge/rep_detector.py is the same algorithm
//   in Python, used to replay logged sessions. If you change one, change
//   the other.
//

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// Pin assignments
#define SDA_PIN    22
#define SCL_PIN    21
#define LED_R      12
#define LED_G      27
#define LED_B      25
#define BUTTON_PIN 13

// MPU-6050
#define MPU_ADDR      0x68
#define PWR_MGMT_1    0x6B
#define GYRO_CONFIG   0x1B
#define GYRO_XOUT_H   0x43
#define GYRO_SCALE    65.5f

// Timing
#define SAMPLE_INTERVAL_MS   10
#define CALIBRATION_SAMPLES  500
#define STARTUP_BUFFER_MS    2000
#define COUNTDOWN_MS         2000

// Rep detector
#define BIAS_TAU_MS          5000   // time constant of the gyro bias average
#define LEARN_SAMPLES        300    // 3 s of movement before the axis sign is fixed

// BLE UUIDs
#define SERVICE_UUID    "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define REP_CHAR_UUID   "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"
#define IMU_CHAR_UUID   "6E400004-B5A3-F393-E0A9-E50E24DCCA9E"

// BLE globals
BLEServer*         bleServer       = nullptr;
BLECharacteristic* repChar         = nullptr;
BLECharacteristic* imuChar         = nullptr;
bool               deviceConnected = false;

// Exercise config
// Thresholds apply to the gyro signal projected onto the principal axis.
// They come from bridge/analyzer.py run over logged sessions.
struct ExerciseConfig {
  char     key[12];
  char     name[20];
  float    threshHigh;
  float    threshLow;
  uint16_t debounceMs;
  uint16_t grinderMs;
  float    grinderMin;
};

#define EXERCISE_COUNT 6

const ExerciseConfig EXERCISES[EXERCISE_COUNT] = {
  { "BENCH",    "Bench Press",     47.5f,  11.9f, 1100, 760,  7.9f  },
  { "CURL",     "Bicep Curl",      124.6f, 31.1f, 1040, 990,  20.8f },
  { "LATERAL",  "Lateral Raise",   98.4f,  24.6f, 1030, 900,  16.4f },
  { "OVERHEAD", "Overhead Press",  64.1f,  16.0f, 940,  480,  10.7f },
  { "ROW",      "Cable Row",       43.1f,  10.8f, 1000, 560,  7.2f  },
  { "TRICEP",   "Tricep Pushdown", 123.5f, 30.9f, 1100, 1220, 20.6f },
};

// Global state
int8_t  activeEx     = 1;  // 0=BENCH, 1=CURL, 2=LATERAL, 3=OVERHEAD, 4=ROW, 5=TRICEP
float   gx = 0, gy = 0, gz = 0;
float   gxOff = 0, gyOff = 0, gzOff = 0;

// Gyro bias (slow running average) and the reading with it removed
const float BIAS_ALPHA = (float)SAMPLE_INTERVAL_MS / (float)(BIAS_TAU_MS + SAMPLE_INTERVAL_MS);
bool    biasReady = false;
float   biasX = 0, biasY = 0, biasZ = 0;
float   wx = 0, wy = 0, wz = 0;

// Principal axis of the current set
enum AxisState { AXIS_IDLE, AXIS_LEARNING, AXIS_LOCKED };
AxisState axisState = AXIS_IDLE;
float   sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0;
float   axisX = 0, axisY = 0, axisZ = 0;
float   learnBuf[LEARN_SAMPLES][3];
int     learnCount = 0;
float   projected  = 0;   // gyro projected onto the principal axis

enum RepState { WAITING, IN_MOTION, COOLDOWN };
RepState repState = WAITING;

int           repCount      = 0;
float         peakThisRep   = 0;
unsigned long motionStartMs = 0;
unsigned long lastRepMs     = 0;
unsigned long lastSampleMs  = 0;
unsigned long readyMs       = 0;

// Button state
bool setActive       = false;
bool lastButtonState = HIGH;

// Forward declarations
void initMPU();
void calibrateGyro();
void readGyro();
void updateBias();
void resetAxis();
void lockAxis(unsigned long now);
void runRepDetection();
void stepRepStateMachine(float val, unsigned long now);
void initBLE();
void sendRepEvent(int count, float peak, unsigned long dur, const char* type);
void sendIMUData();
void setLED(bool r, bool g, bool b);
void ledRed();
void ledYellow();
void ledGreen();
void ledOff();

// LED HELPERS
void setLED(bool r, bool g, bool b) {
  digitalWrite(LED_R, r ? HIGH : LOW);
  digitalWrite(LED_G, g ? HIGH : LOW);
  digitalWrite(LED_B, b ? HIGH : LOW);
}
void ledRed()    { setLED(true,  false, false); }
void ledYellow() { setLED(true,  true,  false); }
void ledGreen()  { setLED(false, true,  false); }
void ledOff()    { setLED(false, false, false); }

// BLE CALLBACKS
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
      Serial.println("STATUS:Set ended. BLE disconnected");
    }
    Serial.println("STATUS:BLE client disconnected. Restarting advertising");
    BLEDevice::startAdvertising();  // ← re-advertise after every disconnect
  }
};

// SETUP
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

// MAIN LOOP
void loop() {
  unsigned long now = millis();

  // Button: detect falling edge (press)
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
      resetAxis();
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

  // IMU sampling
  if (now - lastSampleMs >= SAMPLE_INTERVAL_MS) {
    lastSampleMs = now;

    readGyro();
    updateBias();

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

// BLE INIT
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

// BLE SEND
// AXIS is the principal axis as a unit vector in sensor coordinates,
// written x/y/z. It used to be a single letter (X, Y or Z).
void sendRepEvent(int count, float peak, unsigned long dur, const char* type) {
  char buf[96];
  snprintf(buf, sizeof(buf), "REP:%d,PEAK:%.1f,AXIS:%.2f/%.2f/%.2f,DUR:%lu,TYPE:%s",
    count, peak, axisX, axisY, axisZ, dur, type
  );
  repChar->setValue((uint8_t*)buf, strlen(buf));
  repChar->notify();
}

// P is the gyro projected onto the principal axis, the signal reps are
// counted on. It is 0 until the axis is known.
void sendIMUData() {
  char buf[64];
  snprintf(buf, sizeof(buf), "GX:%.1f,GY:%.1f,GZ:%.1f,P:%.1f", gx, gy, gz, projected);
  imuChar->setValue((uint8_t*)buf, strlen(buf));
  imuChar->notify();
}

// MPU-6050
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
    Serial.println("ERROR:MPU6050 not found. Check wiring. Halting.");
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
  Serial.println("STATUS:Calibrating. Hold sensor completely still...");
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

// GYRO BIAS
// A gyro at rest should read zero but never quite does, and the offset
// found at boot is wrong if the device moved while it was measured. Over
// a set of reps the wrist ends up where it started, so the true rotation
// averages out to zero and whatever is left in a slow running average
// is offset. That average is subtracted from every reading.
void updateBias() {
  if (!biasReady) {
    biasX = gx;
    biasY = gy;
    biasZ = gz;
    biasReady = true;
  }
  biasX += BIAS_ALPHA * (gx - biasX);
  biasY += BIAS_ALPHA * (gy - biasY);
  biasZ += BIAS_ALPHA * (gz - biasZ);

  wx = gx - biasX;
  wy = gy - biasY;
  wz = gz - biasZ;
}

// PRINCIPAL AXIS
void resetAxis() {
  sxx = syy = szz = 0;
  sxy = sxz = syz = 0;
  axisX = axisY = axisZ = 0;
  axisState  = AXIS_IDLE;
  learnCount = 0;
  projected  = 0;
}

// An axis has two directions, and which one counts as positive decides
// which half of the rep gets counted. After 3 s of movement both halves
// have been seen, so the direction is chosen here: the faster half of
// the rep becomes positive. The stored samples are then run through the
// state machine so reps done during those 3 s are still counted.
void lockAxis(unsigned long now) {
  float maxPos = -1e30f;
  float maxNeg = -1e30f;
  for (int i = 0; i < LEARN_SAMPLES; i++) {
    float p = learnBuf[i][0] * axisX + learnBuf[i][1] * axisY + learnBuf[i][2] * axisZ;
    if (p > maxPos)  maxPos = p;
    if (-p > maxNeg) maxNeg = -p;
  }
  if (maxNeg > maxPos) {
    axisX = -axisX;
    axisY = -axisY;
    axisZ = -axisZ;
  }

  axisState = AXIS_LOCKED;

  unsigned long firstMs = now - (unsigned long)(LEARN_SAMPLES - 1) * SAMPLE_INTERVAL_MS;
  for (int i = 0; i < LEARN_SAMPLES; i++) {
    projected = learnBuf[i][0] * axisX + learnBuf[i][1] * axisY + learnBuf[i][2] * axisZ;
    stepRepStateMachine(projected, firstMs + (unsigned long)i * SAMPLE_INTERVAL_MS);
  }
}

// REP DETECTION
// Runs once per gyro sample while a set is active.
void runRepDetection() {
  if (activeEx < 0) return;

  unsigned long now = millis();
  if (now < readyMs) return;

  const ExerciseConfig& ex = EXERCISES[activeEx];

  // Nothing happens until the first movement of the set. The gyro vector
  // at that moment is the first guess for the axis.
  if (axisState == AXIS_IDLE) {
    float magSq = wx * wx + wy * wy + wz * wz;
    if (magSq <= ex.threshHigh * ex.threshHigh) return;

    float inv = 1.0f / sqrtf(magSq);
    axisX = wx * inv;
    axisY = wy * inv;
    axisZ = wz * inv;
    axisState  = AXIS_LEARNING;
    learnCount = 0;
  }

  // S = sum of w * w^T over the set so far. Its dominant eigenvector is
  // the axis the wrist rotates about most, whichever way the sensor is
  // strapped on. S is symmetric, so six numbers are enough.
  sxx += wx * wx;
  syy += wy * wy;
  szz += wz * wz;
  sxy += wx * wy;
  sxz += wx * wz;
  syz += wy * wz;

  // One power-iteration step per sample: axis <- S * axis, normalised.
  // That is enough to keep the axis on the dominant eigenvector as S
  // grows. S is positive semi-definite, so the new axis never points
  // against the old one and the direction cannot flip by itself.
  float nx = sxx * axisX + sxy * axisY + sxz * axisZ;
  float ny = sxy * axisX + syy * axisY + syz * axisZ;
  float nz = sxz * axisX + syz * axisY + szz * axisZ;
  float normSq = nx * nx + ny * ny + nz * nz;
  if (normSq > 0) {
    float inv = 1.0f / sqrtf(normSq);
    axisX = nx * inv;
    axisY = ny * inv;
    axisZ = nz * inv;
  }

  if (axisState == AXIS_LEARNING) {
    learnBuf[learnCount][0] = wx;
    learnBuf[learnCount][1] = wy;
    learnBuf[learnCount][2] = wz;
    learnCount++;
    if (learnCount == LEARN_SAMPLES) lockAxis(now);
    return;
  }

  // One signed number: positive in one half of a rep, negative in the
  // other. Only the positive half can start a rep, so the way back is
  // not counted as a second rep.
  projected = wx * axisX + wy * axisY + wz * axisZ;
  stepRepStateMachine(projected, now);
}

// REP STATE MACHINE
void stepRepStateMachine(float val, unsigned long now) {
  const ExerciseConfig& ex = EXERCISES[activeEx];

  switch (repState) {
    // Two thresholds instead of one. If a rep only had to cross a single
    // value, noise sitting right at that value would flicker the state
    // back and forth and count one rep as several. Requiring the signal
    // to climb above threshHigh to start, then drop below the lower
    // threshLow to finish, gives it room to settle without flickering.
    case WAITING:
      if (val > ex.threshHigh) {
        repState      = IN_MOTION;
        peakThisRep   = val;
        motionStartMs = now;
      }
      break;

    case IN_MOTION: {
      if (val > peakThisRep) peakThisRep = val;

      unsigned long elapsed = now - motionStartMs;
      // normalRepDone: a clean rep, signal dropped back below threshLow.
      // grinderRepDone: a slow, labored rep near failure that never drops
      // cleanly below threshLow. Without this path those reps would never
      // finish and the count would stall on the last rep of a hard set.
      bool normalRepDone  = (val < ex.threshLow)  && (now - lastRepMs >= ex.debounceMs);
      bool grinderRepDone = (val > ex.grinderMin) && (elapsed >= ex.grinderMs) && (now - lastRepMs >= ex.debounceMs);

      if (normalRepDone || grinderRepDone) {
        repCount++;
        lastRepMs = now;

        const char* repType = grinderRepDone ? "GRINDER" : "NORMAL";

        Serial.print("REP:");
        Serial.print(repCount);
        Serial.print(",PEAK:");
        Serial.print(peakThisRep, 1);
        Serial.print(",AXIS:");
        Serial.print(axisX, 2);
        Serial.print("/");
        Serial.print(axisY, 2);
        Serial.print("/");
        Serial.print(axisZ, 2);
        Serial.print(",DUR:");
        Serial.print(elapsed);
        Serial.print(",TYPE:");
        Serial.println(repType);

        if (deviceConnected) {
          sendRepEvent(repCount, peakThisRep, elapsed, repType);
        }

        repState = COOLDOWN;

      } else if (val < ex.grinderMin && elapsed > 300 && peakThisRep < ex.threshHigh) {
        // Motion died without crossing threshold. Treated as a false
        // start, not a rep, and reset back to WAITING.
        repState = WAITING;
      }
      break;
    }

    // Blocks a new rep from being counted for debounceMs after the last
    // one finished. The hand settling or a cable rebounding after a real
    // rep can look like a second small motion. Without this cooldown that
    // wobble would get counted as an extra rep. debounceMs is half the
    // rep period measured in the logs, so reps more than twice as fast
    // as the logged ones would be missed.
    case COOLDOWN:
      if (now - lastRepMs >= ex.debounceMs) {
        repState = WAITING;
      }
      break;
  }
}
