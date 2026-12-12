#!/usr/bin/env python3
"""Wait until this Mac is quiet enough for a deploy build and its guarded git/SSH probes.

Samples the 1-minute load average (relative to CPU count) and macOS free-memory
percentage. Requires several consecutive quiet samples. After the maximum wait it
proceeds with a warning: the deploy guard retries read-only git calls, and every
safety check still runs. Never blocks on the platform lacking a signal.
"""
import os
import subprocess
import sys
import time


def env_number(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


def memory_free_percent():
    try:
        out = subprocess.check_output(['sysctl', '-n', 'kern.memorystatus_level'],
                                      text=True, timeout=5, stderr=subprocess.DEVNULL)
        return float(out.strip())
    except Exception:
        return None  # unknown (non-macOS): do not block on it


def is_quiet(load1, cpus, free_pct, max_load_per_cpu, min_free_pct):
    if load1 > max_load_per_cpu * cpus:
        return False, f'load {load1:.1f} > {max_load_per_cpu * cpus:.1f} ({max_load_per_cpu:g} per CPU, {cpus} CPUs)'
    if free_pct is not None and free_pct < min_free_pct:
        return False, f'free memory {free_pct:.0f}% < {min_free_pct:g}%'
    return True, 'quiet'


def say(message):
    print(message, flush=True)  # piped deploy logs must show the wait as it happens


def wait_quiet(sample=None, sleep=time.sleep, clock=time.monotonic, log=say, label='deploy'):
    max_wait = env_number('DEPLOY_QUIET_MAX_WAIT_SECONDS', 1800)
    interval = env_number('DEPLOY_QUIET_POLL_SECONDS', 10)
    needed = int(env_number('DEPLOY_QUIET_CONSECUTIVE', 3))
    max_load = env_number('DEPLOY_QUIET_MAX_LOAD_PER_CPU', 0.5)
    min_free = env_number('DEPLOY_QUIET_MIN_FREE_MEMORY_PERCENT', 15)
    if max_wait <= 0:
        log('Idle wait disabled (DEPLOY_QUIET_MAX_WAIT_SECONDS<=0).')
        return True
    sample = sample or (lambda: (os.getloadavg()[0], os.cpu_count() or 1, memory_free_percent()))
    started = clock()
    streak = 0
    last_report = None
    while True:
        load1, cpus, free = sample()
        ok, reason = is_quiet(load1, cpus, free, max_load, min_free)
        streak = streak + 1 if ok else 0
        if streak >= needed:
            log(f'Mac is quiet for {label} (load {load1:.1f}/{cpus} CPUs, free memory '
                f'{"n/a" if free is None else f"{free:.0f}%"}) after {clock() - started:.0f}s.')
            return True
        elapsed = clock() - started
        if elapsed >= max_wait:
            log(f'WARNING: Mac still busy for {label} after {max_wait:.0f}s ({reason}); proceeding. '
                'The guard retries read-only git calls; all safety checks still apply.')
            return False
        if last_report is None or elapsed - last_report >= 60 or last_report == 0:
            log(f'Waiting for a quiet Mac before {label}: {reason}; '
                f'{elapsed:.0f}s of at most {max_wait:.0f}s used. Other builds, tsc or local AI jobs may be running.')
            last_report = elapsed if elapsed else 0.0001
        sleep(interval)


if __name__ == '__main__':
    wait_quiet(label=sys.argv[1] if len(sys.argv) > 1 else 'deploy')
