#include <windows.h>
#include <delayimp.h>
#include <cstring>

static FARPROC WINAPI host(unsigned event, PDelayLoadInfo info) {
    if (event == dliNotePreLoadLibrary && _stricmp(info->szDll, "node.exe") == 0)
        return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
    return nullptr;
}
#ifdef __MINGW32__
// 与 MinGW-w64 的 delayimp.h 声明保持一致，MSVC 的钩子是常量。
extern "C" {
PfnDliHook __pfnDliNotifyHook2 = host;
}
#else
extern "C" const PfnDliHook __pfnDliNotifyHook2 = host;
#endif
