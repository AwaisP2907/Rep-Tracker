// Runs the detector code of firmware/esp32_rep_tracker.ino on a computer.
// Reads gyro samples ("gx gy gz" per line) from standard input, feeds
// them to the firmware's own functions as if a set were active, and
// prints every BLE rep message the firmware sends.
//
// Usage: harness <index into EXERCISES[]> < samples.txt

#include <cstdlib>

#include "arduino_stubs.h"
#include "../../firmware/esp32_rep_tracker.ino"

int main(int argc, char** argv) {
  if (argc < 2) return 1;
  activeEx = (int8_t)atoi(argv[1]);

  initBLE();
  deviceConnected = true;

  // Same steps as a button press, without the countdown.
  setActive = true;
  repCount  = 0;
  repState  = WAITING;
  resetAxis();
  readyMs = 0;

  double x, y, z;
  unsigned long i = 0;
  while (scanf("%lf %lf %lf", &x, &y, &z) == 3) {
    fakeMillis = i * SAMPLE_INTERVAL_MS;
    i++;
    gx = (float)x;
    gy = (float)y;
    gz = (float)z;
    updateBias();
    runRepDetection();
  }
  return 0;
}
