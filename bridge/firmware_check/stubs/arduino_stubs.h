// Stand-ins for the Arduino, Wire and BLE libraries, so the firmware
// file can be compiled and run on a computer by firmware_check.py.
// They do nothing except hand back the BLE rep messages.
#pragma once

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>

#define HIGH 1
#define LOW 0
#define OUTPUT 1
#define INPUT_PULLUP 2

static unsigned long fakeMillis = 0;
inline unsigned long millis() { return fakeMillis; }
inline void delay(unsigned long) {}
inline void pinMode(int, int) {}
inline void digitalWrite(int, int) {}
inline int  digitalRead(int) { return HIGH; }

struct SerialStub {
  void begin(long) {}
  template <class T> void print(T) {}
  template <class T> void print(T, int) {}
  template <class T> void println(T) {}
  template <class T> void println(T, int) {}
};
static SerialStub Serial;

struct WireStub {
  void begin(int, int) {}
  void beginTransmission(int) {}
  void write(int) {}
  int  endTransmission(bool = true) { return 0; }
  int  requestFrom(int, int, bool) { return 0; }
  int  read() { return 0; }
};
static WireStub Wire;

struct BLE2902 {};

struct BLECharacteristic {
  static const int PROPERTY_NOTIFY = 1;
  char last[128] = "";
  void addDescriptor(BLE2902*) {}
  void setValue(uint8_t* data, size_t len) {
    if (len > sizeof(last) - 1) len = sizeof(last) - 1;
    memcpy(last, data, len);
    last[len] = 0;
  }
  void notify() { printf("%s\n", last); }   // the message a phone would get
};

struct BLEService {
  BLECharacteristic* createCharacteristic(const char*, int) { return new BLECharacteristic(); }
  void start() {}
};

struct BLEServer;
struct BLEServerCallbacks {
  virtual ~BLEServerCallbacks() {}
  virtual void onConnect(BLEServer*) {}
  virtual void onDisconnect(BLEServer*) {}
};

struct BLEServer {
  void setCallbacks(BLEServerCallbacks*) {}
  BLEService* createService(const char*) { return new BLEService(); }
};

struct BLEAdvertising {
  void addServiceUUID(const char*) {}
  void setScanResponse(bool) {}
};

struct BLEDevice {
  static void init(const char*) {}
  static BLEServer* createServer() { return new BLEServer(); }
  static BLEAdvertising* getAdvertising() { static BLEAdvertising a; return &a; }
  static void startAdvertising() {}
};
