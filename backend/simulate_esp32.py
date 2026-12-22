"""Run python simulate_esp32.py [base_url] until Ctrl+C. Posts live demo data."""
import argparse
import json
import random
import time

import requests

DEFAULT_URL = "http://localhost:5000"


def post(url, payload):
    print(f"{time.strftime('%H:%M:%S')} POST {url} {json.dumps(payload)}", flush=True)
    try:
        response = requests.post(url, json=payload, timeout=2)
        print(f"  HTTP {response.status_code}", flush=True)
    except requests.RequestException as error:
        print(f"  Request failed: {error}", flush=True)


def simulate(base_url):
    api = base_url.rstrip("/") + "/api"
    weight = 500
    temp = 30.5
    humidity = 72
    # Each tick is five seconds. Choose a sip every 4 to 12 ticks.
    ticks_left = random.randint(4, 12)
    amount = random.randint(80, 250)
    next_tick = time.monotonic()

    while True:
        # Refill before lifting the cup. A refill never counts as a sip.
        if ticks_left == 2 and weight < amount:
            weight = 500
        if ticks_left == 0:
            weight -= amount

        temp = round(max(27, min(33, temp + random.uniform(-0.2, 0.2))), 1)
        humidity = max(60, min(85, humidity + random.randint(-1, 1)))
        post(api + "/telemetry", {
            "weight_ml": weight, "temp_c": temp,
            "humidity": humidity, "lifted": ticks_left == 1,
        })
        if ticks_left == 0:
            post(api + "/sip", {"amount_ml": amount})
            ticks_left = random.randint(4, 12)
            amount = random.randint(80, 250)

        ticks_left -= 1
        # Account for time spent waiting for HTTP responses.
        next_tick += 5
        time.sleep(max(0, next_tick - time.monotonic()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", nargs="?", default=DEFAULT_URL,
                        help=f"Backend URL (default: {DEFAULT_URL})")
    try:
        simulate(parser.parse_args().base_url)
    except KeyboardInterrupt:
        print("\nSimulator stopped.")
