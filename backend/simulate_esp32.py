"""Run alongside app.py. Sends real demo readings until Ctrl+C."""
import random
import time

import requests

API = "http://127.0.0.1:5000/api"


def simulate():
    weight = 500
    tick = 0
    while True:
        try:
            # Lift every 30 seconds, then drink or refill on put-down.
            if tick and tick % 6 == 0:
                if weight < 120:
                    weight = 500
                else:
                    amount = random.randint(40, 120)
                    requests.post(API + "/sip", json={"amount_ml": amount}, timeout=2).raise_for_status()
                    weight -= amount
            reading = dict(weight_ml=weight, temp_c=30.5, humidity=72, lifted=tick % 6 == 5)
            requests.post(API + "/telemetry", json=reading, timeout=2).raise_for_status()
            status = requests.get(API + "/status", timeout=2)
            status.raise_for_status()
            print(status.json())
        except requests.RequestException as error:
            print("Connection issue:", error)
        tick += 1
        time.sleep(5)


if __name__ == "__main__":
    simulate()
