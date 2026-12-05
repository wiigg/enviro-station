import os
from subprocess import check_output


def env_int(name, fallback):
    raw_value = os.getenv(name)
    if raw_value is None:
        return fallback
    try:
        return int(raw_value)
    except ValueError:
        return fallback


def get_cpu_temperature():
    """Get CPU temperature"""
    with open("/sys/class/thermal/thermal_zone0/temp", "r") as f:
        temp = f.read()
        temp = int(temp) / 1000.0
    return temp


def get_serial_number():
    """Get Raspberry Pi serial number"""
    with open("/proc/cpuinfo", "r") as f:
        for line in f:
            if line[0:6] == "Serial":
                return line.split(":")[1].strip()


def check_wifi():
    """Check Wi-Fi for connection"""
    try:
        return bool(check_output(["hostname", "-I"]).strip())
    except Exception:
        return False
