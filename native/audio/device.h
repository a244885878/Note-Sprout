#pragma once
#include "audio.h"
bool open_device(ns_engine *, bool muted);
bool device_muted();
void close_device();
bool interrupted();
