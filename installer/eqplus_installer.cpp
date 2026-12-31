#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include <windows.h>
#include <windowsx.h>
#include <dwmapi.h>
#include <objidl.h>
#include <shobjidl.h>
#include <shlobj.h>
#include <shellapi.h>
#include <gdiplus.h>
#include <algorithm>
#include <string>
#include <vector>
#include <cmath>
#include <atomic>
#include "resource.h"
#include "version_gen.h"

#ifndef EQPLUS_VERSION_W
#define EQPLUS_VERSION_W L"0.7.8"
#endif

#ifndef DWMWA_WINDOW_CORNER_PREFERENCE
#define DWMWA_WINDOW_CORNER_PREFERENCE 33
#endif

#ifndef DWMWCP_ROUND
#define DWMWCP_ROUND 2
#endif

#ifndef DWMWA_BORDER_COLOR
#define DWMWA_BORDER_COLOR 34
#endif

using namespace Gdiplus;

static const UINT WM_INSTALL_DONE = WM_APP + 1;
static const UINT_PTR TIMER_ANIM  = 1;

// Логические размеры окна (масштабируются под DPI монитора)
static const int LOGICAL_W = 542;
static const int LOGICAL_H = 186;

enum class InstallMode {
    Fresh = 0,
    Upgrade,
    Reinstall,
    Downgrade,
};

enum class HitTarget {
    None = 0,
    Close,
    Install,
    Browse,
    Cancel,
};

struct AppCtx {
    HWND hwnd = nullptr;
    float dpiScale = 1.0f;
    std::wstring version = EQPLUS_VERSION_W;
    std::wstring installedVersion;
    InstallMode mode = InstallMode::Fresh;
    std::wstring installDir;
    std::wstring errorText;

    Image* logoImg = nullptr;
    PrivateFontCollection* pfcMed = nullptr;
    PrivateFontCollection* pfcBold = nullptr;
    FontFamily* famMed = nullptr;
    FontFamily* famBold = nullptr;

    HitTarget hover = HitTarget::None;
    HitTarget pressed = HitTarget::None;

    bool installing = false;
    bool failed = false;
    bool isRu = false;
    float animPhase = 0.0f;

    RECT rcClose{};
    RECT rcInstall{};
    RECT rcBrowse{};
    RECT rcCancel{};
};

static AppCtx g_ctx;

static const wchar_t* tr(const wchar_t* ru, const wchar_t* en) {
    return g_ctx.isRu ? ru : en;
}

static int sx(int px) {
    return static_cast<int>(std::lround(px * g_ctx.dpiScale));
}

static RectF toRectF(const RECT& r) {
    return RectF(
        static_cast<REAL>(r.left),
        static_cast<REAL>(r.top),
        static_cast<REAL>(r.right - r.left),
        static_cast<REAL>(r.bottom - r.top)
    );
}

static void addRoundedRect(GraphicsPath& path, const RectF& r, REAL radius) {
    REAL d = radius * 2.0f;
    if (d > r.Width)  d = r.Width;
    if (d > r.Height) d = r.Height;
    path.AddArc(r.X, r.Y, d, d, 180.0f, 90.0f);
    path.AddArc(r.X + r.Width - d, r.Y, d, d, 270.0f, 90.0f);
    path.AddArc(r.X + r.Width - d, r.Y + r.Height - d, d, d, 0.0f, 90.0f);
    path.AddArc(r.X, r.Y + r.Height - d, d, d, 90.0f, 90.0f);
    path.CloseFigure();
}

static std::wstring getDefaultInstallDir() {
    wchar_t buf[MAX_PATH] = {};
    if (SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, SHGFP_TYPE_CURRENT, buf))) {
        std::wstring base(buf);
        if (!base.empty() && base.back() != L'\\') base.push_back(L'\\');
        return base + L"EQPlus by RBS";
    }
    return L"C:\\Program Files\\EQPlus by RBS";
}

static int compareVersions(const std::wstring& a, const std::wstring& b) {
    auto parse = [](const std::wstring& s) {
        int v[3] = { 0, 0, 0 };
        int idx = 0;
        for (wchar_t ch : s) {
            if (ch == L'v' || ch == L'V') continue;
            if (ch >= L'0' && ch <= L'9') {
                v[idx] = v[idx] * 10 + (ch - L'0');
            } else if (ch == L'.' && idx < 2) {
                ++idx;
            } else {
                break;
            }
        }
        return std::tuple<int, int, int>(v[0], v[1], v[2]);
    };
    auto pa = parse(a);
    auto pb = parse(b);
    if (pa < pb) return -1;
    if (pa > pb) return 1;
    return 0;
}

static std::wstring readRegString(HKEY hKey, const wchar_t* name) {
    DWORD type = 0;
    DWORD size = 0;
    if (RegQueryValueExW(hKey, name, nullptr, &type, nullptr, &size) != ERROR_SUCCESS) return L"";
    if ((type != REG_SZ && type != REG_EXPAND_SZ) || size < 2) return L"";
    std::wstring val(size / sizeof(wchar_t), L'\0');
    if (RegQueryValueExW(hKey, name, nullptr, &type, reinterpret_cast<LPBYTE>(val.data()), &size) != ERROR_SUCCESS) {
        return L"";
    }
    while (!val.empty() && val.back() == L'\0') val.pop_back();
    return val;
}

static void detectExistingInstallation() {
    g_ctx.mode = InstallMode::Fresh;
    g_ctx.installedVersion.clear();
    g_ctx.installDir = getDefaultInstallDir();

    struct RegRoot {
        HKEY root;
        const wchar_t* path;
    };
    const RegRoot roots[] = {
        { HKEY_CURRENT_USER,  L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall" },
        { HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall" },
        { HKEY_LOCAL_MACHINE, L"SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall" },
    };

    for (const auto& r : roots) {
        HKEY hUninstall = nullptr;
        if (RegOpenKeyExW(r.root, r.path, 0, KEY_READ, &hUninstall) != ERROR_SUCCESS) continue;

        wchar_t subName[256] = {};
        for (DWORD idx = 0; ; ++idx) {
            DWORD subLen = 256;
            if (RegEnumKeyExW(hUninstall, idx, subName, &subLen, nullptr, nullptr, nullptr, nullptr) != ERROR_SUCCESS) {
                break;
            }
            HKEY hSub = nullptr;
            if (RegOpenKeyExW(hUninstall, subName, 0, KEY_READ, &hSub) != ERROR_SUCCESS) continue;

            std::wstring displayName = readRegString(hSub, L"DisplayName");
            std::wstring lowerName = displayName;
            for (auto& ch : lowerName) ch = static_cast<wchar_t>(towlower(ch));

            if (lowerName.find(L"eqplus") != std::wstring::npos) {
                std::wstring loc = readRegString(hSub, L"InstallLocation");
                while (loc.size() > 3 && (loc.back() == L'\\' || loc.back() == L'"')) loc.pop_back();
                if (!loc.empty() && loc.front() == L'"') loc.erase(loc.begin());

                if (loc.empty()) {
                    std::wstring uninst = readRegString(hSub, L"UninstallString");
                    if (!uninst.empty() && uninst.front() == L'"') uninst.erase(uninst.begin());
                    size_t q = uninst.find(L'"');
                    if (q != std::wstring::npos) uninst.resize(q);
                    size_t slash = uninst.find_last_of(L"\\/");
                    if (slash != std::wstring::npos) loc = uninst.substr(0, slash);
                }

                std::wstring ver = readRegString(hSub, L"DisplayVersion");
                if (!loc.empty() && GetFileAttributesW((loc + L"\\eqplus by rbs.exe").c_str()) != INVALID_FILE_ATTRIBUTES) {
                    g_ctx.installDir = loc;
                    g_ctx.installedVersion = ver;
                    if (!ver.empty()) {
                        int cmp = compareVersions(g_ctx.version, ver);
                        g_ctx.mode = (cmp > 0) ? InstallMode::Upgrade
                                   : (cmp == 0) ? InstallMode::Reinstall
                                   : InstallMode::Downgrade;
                    } else {
                        g_ctx.mode = InstallMode::Reinstall;
                    }
                    RegCloseKey(hSub);
                    RegCloseKey(hUninstall);
                    return;
                }
            }
            RegCloseKey(hSub);
        }
        RegCloseKey(hUninstall);
    }
}

static Image* loadPngFromResource(HINSTANCE hInst, int resId) {
    HRSRC hRes = FindResourceW(hInst, MAKEINTRESOURCEW(resId), RT_RCDATA);
    if (!hRes) return nullptr;
    DWORD sz = SizeofResource(hInst, hRes);
    if (sz == 0) return nullptr;
    HGLOBAL hMem = LoadResource(hInst, hRes);
    if (!hMem) return nullptr;
    void* pData = LockResource(hMem);
    if (!pData) return nullptr;

    HGLOBAL hCopy = GlobalAlloc(GMEM_MOVEABLE, sz);
    if (!hCopy) return nullptr;
    void* pCopy = GlobalLock(hCopy);
    if (!pCopy) {
        GlobalFree(hCopy);
        return nullptr;
    }
    memcpy(pCopy, pData, sz);
    GlobalUnlock(hCopy);

    IStream* stream = nullptr;
    if (FAILED(CreateStreamOnHGlobal(hCopy, TRUE, &stream)) || !stream) {
        GlobalFree(hCopy);
        return nullptr;
    }
    Image* img = Image::FromStream(stream);
    stream->Release();
    if (img && img->GetLastStatus() != Ok) {
        delete img;
        return nullptr;
    }
    return img;
}

static bool loadFontFromResource(HINSTANCE hInst, int resId, PrivateFontCollection*& outPfc, FontFamily*& outFam) {
    HRSRC hRes = FindResourceW(hInst, MAKEINTRESOURCEW(resId), RT_RCDATA);
    if (!hRes) return false;
    DWORD sz = SizeofResource(hInst, hRes);
    if (sz == 0) return false;
    HGLOBAL hMem = LoadResource(hInst, hRes);
    if (!hMem) return false;
    void* pData = LockResource(hMem);
    if (!pData) return false;

    auto* pfc = new PrivateFontCollection();
    if (pfc->AddMemoryFont(pData, static_cast<INT>(sz)) != Ok) {
        delete pfc;
        return false;
    }
    INT count = pfc->GetFamilyCount();
    if (count <= 0) {
        delete pfc;
        return false;
    }
    auto* fam = new FontFamily();
    INT found = 0;
    if (pfc->GetFamilies(1, fam, &found) != Ok || found < 1) {
        delete fam;
        delete pfc;
        return false;
    }
    outPfc = pfc;
    outFam = fam;
    return true;
}

static bool extractNsisPayload(std::wstring& outPath) {
    HRSRC hRes = FindResourceW(nullptr, MAKEINTRESOURCEW(IDR_NSIS_PAYLOAD), RT_RCDATA);
    if (!hRes) return false;
    DWORD sz = SizeofResource(nullptr, hRes);
    if (sz == 0) return false;
    HGLOBAL hMem = LoadResource(nullptr, hRes);
    if (!hMem) return false;
    void* pData = LockResource(hMem);
    if (!pData) return false;

    wchar_t tempDir[MAX_PATH] = {};
    if (GetTempPathW(MAX_PATH, tempDir) == 0) return false;

    outPath = std::wstring(tempDir) + L"eqplus_nsis_payload_" + std::to_wstring(GetCurrentProcessId()) + L".exe";
    HANDLE hFile = CreateFileW(outPath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_TEMPORARY, nullptr);
    if (hFile == INVALID_HANDLE_VALUE) return false;

    const BYTE* ptr = static_cast<const BYTE*>(pData);
    DWORD remaining = sz;
    while (remaining > 0) {
        DWORD written = 0;
        if (!WriteFile(hFile, ptr, remaining, &written, nullptr) || written == 0) {
            CloseHandle(hFile);
            DeleteFileW(outPath.c_str());
            return false;
        }
        ptr += written;
        remaining -= written;
    }
    CloseHandle(hFile);
    return true;
}

static bool dirNeedsElevation(const std::wstring& dir) {
    wchar_t pf[MAX_PATH] = {};
    if (SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_PROGRAM_FILES, nullptr, SHGFP_TYPE_CURRENT, pf))) {
        std::wstring pfStr(pf);
        if (dir.size() >= pfStr.size() && _wcsnicmp(dir.c_str(), pfStr.c_str(), pfStr.size()) == 0) {
            return true;
        }
    }
    wchar_t pf86[MAX_PATH] = {};
    if (SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_PROGRAM_FILESX86, nullptr, SHGFP_TYPE_CURRENT, pf86))) {
        std::wstring pfStr(pf86);
        if (dir.size() >= pfStr.size() && _wcsnicmp(dir.c_str(), pfStr.c_str(), pfStr.size()) == 0) {
            return true;
        }
    }
    return false;
}

static DWORD runEmbeddedInstaller(const std::wstring& installDir, bool silentOnly) {
    std::wstring payloadPath;
    if (!extractNsisPayload(payloadPath)) {
        return ERROR_FILE_NOT_FOUND;
    }

    // По спецификации NSIS параметр /D= должен быть ПОСЛЕДНИМ и БЕЗ кавычек вокруг пути
    std::wstring params = L"/S";
    if (!installDir.empty()) {
        std::wstring cleanDir = installDir;
        while (cleanDir.size() > 3 && cleanDir.back() == L'\\') {
            cleanDir.pop_back();
        }
        params += L" /D=" + cleanDir;
    }

    SHELLEXECUTEINFOW sei{};
    sei.cbSize = sizeof(sei);
    sei.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    sei.hwnd = g_ctx.hwnd;
    sei.lpVerb = dirNeedsElevation(installDir) ? L"runas" : L"open";
    sei.lpFile = payloadPath.c_str();
    sei.lpParameters = params.c_str();
    sei.nShow = SW_HIDE;

    DWORD exitCode = 1;
    if (ShellExecuteExW(&sei) && sei.hProcess) {
        WaitForSingleObject(sei.hProcess, INFINITE);
        GetExitCodeProcess(sei.hProcess, &exitCode);
        CloseHandle(sei.hProcess);
    } else {
        exitCode = GetLastError();
        if (exitCode == 0) exitCode = 1;
    }

    DeleteFileW(payloadPath.c_str());

    if (exitCode == 0 && !silentOnly && !installDir.empty()) {
        std::wstring exePath = installDir;
        if (!exePath.empty() && exePath.back() != L'\\') exePath.push_back(L'\\');
        exePath += L"eqplus by rbs.exe";
        if (GetFileAttributesW(exePath.c_str()) != INVALID_FILE_ATTRIBUTES) {
            ShellExecuteW(nullptr, L"open", exePath.c_str(), nullptr, installDir.c_str(), SW_SHOWNORMAL);
        }
    }

    return exitCode;
}

static DWORD WINAPI installWorkerThread(LPVOID) {
    DWORD code = runEmbeddedInstaller(g_ctx.installDir, false);
    PostMessageW(g_ctx.hwnd, WM_INSTALL_DONE, static_cast<WPARAM>(code), 0);
    return 0;
}

static void pickInstallFolder(HWND owner) {
    IFileOpenDialog* dlg = nullptr;
    if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dlg))) || !dlg) {
        return;
    }

    DWORD opts = 0;
    if (SUCCEEDED(dlg->GetOptions(&opts))) {
        dlg->SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
    }
    dlg->SetTitle(tr(L"Выберите папку для установки EQPlus by RBS", L"Choose installation folder for EQPlus by RBS"));

    if (SUCCEEDED(dlg->Show(owner))) {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dlg->GetResult(&item)) && item) {
            PWSTR pszPath = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &pszPath)) && pszPath) {
                std::wstring chosen(pszPath);
                CoTaskMemFree(pszPath);
                while (chosen.size() > 3 && chosen.back() == L'\\') {
                    chosen.pop_back();
                }
                // Если пользователь выбрал родительскую папку (не содержащую EQPlus), добавляем подпапку EQPlus by RBS
                std::wstring lower = chosen;
                for (auto& ch : lower) ch = static_cast<wchar_t>(towlower(ch));
                if (lower.find(L"eqplus") == std::wstring::npos) {
                    if (!chosen.empty() && chosen.back() != L'\\') chosen.push_back(L'\\');
                    chosen += L"EQPlus by RBS";
                }
                g_ctx.installDir = chosen;
                g_ctx.failed = false;
                g_ctx.errorText.clear();
                InvalidateRect(owner, nullptr, FALSE);
            }
            item->Release();
        }
    }
    dlg->Release();
}

static void updateLayoutRects() {
    const int w = sx(LOGICAL_W);
    g_ctx.rcClose = { w - sx(38), sx(10), w - sx(10), sx(38) };

    const int btnY = sx(126);
    const int btnH = sx(36);
    const int x0 = sx(96);
    const int gap = sx(10);

    g_ctx.rcInstall = { x0, btnY, x0 + sx(144), btnY + btnH };
    g_ctx.rcBrowse  = { g_ctx.rcInstall.right + gap, btnY, g_ctx.rcInstall.right + gap + sx(148), btnY + btnH };
    g_ctx.rcCancel  = { g_ctx.rcBrowse.right + gap, btnY, g_ctx.rcBrowse.right + gap + sx(98), btnY + btnH };
}

static HitTarget hitTest(POINT pt) {
    if (PtInRect(&g_ctx.rcClose, pt)) return HitTarget::Close;
    if (!g_ctx.installing) {
        if (PtInRect(&g_ctx.rcInstall, pt)) return HitTarget::Install;
        if (PtInRect(&g_ctx.rcBrowse, pt))  return HitTarget::Browse;
        if (PtInRect(&g_ctx.rcCancel, pt))  return HitTarget::Cancel;
    }
    return HitTarget::None;
}

static void drawButton(
    Graphics& g,
    const RECT& rc,
    const wchar_t* label,
    bool primary,
    bool hovered,
    bool pressed,
    const Font& font
) {
    RectF rf = toRectF(rc);
    REAL radius = static_cast<REAL>(sx(8));

    Color fill;
    Color border;
    Color textColor;
    if (primary) {
        fill = pressed ? Color(255, 146, 132, 240)
             : hovered ? Color(255, 184, 172, 255)
                       : Color(255, 169, 155, 255); // #A99BFF
        border = Color(255, 198, 188, 255);
        textColor = Color(255, 9, 9, 13);           // #09090D
    } else {
        fill = pressed ? Color(255, 20, 20, 30)
             : hovered ? Color(255, 34, 34, 50)
                       : Color(255, 26, 26, 38);    // #1A1A26
        border = hovered ? Color(255, 72, 70, 106) : Color(255, 44, 44, 64);
        textColor = Color(255, 236, 235, 245);      // #ECEBF5
    }

    GraphicsPath path;
    addRoundedRect(path, rf, radius);
    SolidBrush fillBrush(fill);
    g.FillPath(&fillBrush, &path);

    Pen borderPen(border, 1.0f);
    g.DrawPath(&borderPen, &path);

    SolidBrush textBrush(textColor);
    StringFormat fmt(StringFormat::GenericTypographic());
    fmt.SetAlignment(StringAlignmentCenter);
    fmt.SetLineAlignment(StringAlignmentCenter);
    fmt.SetFormatFlags(fmt.GetFormatFlags() | StringFormatFlagsNoWrap);
    RectF textRf(rf.X, rf.Y - 1.0f * g_ctx.dpiScale, rf.Width, rf.Height);
    g.DrawString(label, -1, &font, textRf, &fmt, &textBrush);
}

static void paintWindow(HWND hwnd) {
    PAINTSTRUCT ps{};
    HDC hdc = BeginPaint(hwnd, &ps);

    RECT client{};
    GetClientRect(hwnd, &client);
    int w = client.right - client.left;
    int h = client.bottom - client.top;

    // Двойная буферизация для идеальной плавности без мерцания
    HDC memDC = CreateCompatibleDC(hdc);
    HBITMAP memBmp = CreateCompatibleBitmap(hdc, w, h);
    HGDIOBJ oldBmp = SelectObject(memDC, memBmp);

    {
        Graphics g(memDC);
        g.SetSmoothingMode(SmoothingModeHighQuality);
        g.SetTextRenderingHint(TextRenderingHintClearTypeGridFit);
        g.SetInterpolationMode(InterpolationModeHighQualityBicubic);

        // 1. Тёмный фон карточки (#111118) + мини-свечение за иконкой + фоновые пиксели как на сайте
        SolidBrush bgBrush(Color(255, 17, 17, 24));
        g.FillRectangle(&bgBrush, 0, 0, w, h);

        const int logoSize = sx(52);
        const int logoX = sx(26);
        const int logoY = sx(32);

        // Мягкое лавандовое мини-свечение вокруг иконки (#A99BFF)
        {
            const REAL glowCx = static_cast<REAL>(logoX + logoSize / 2);
            const REAL glowCy = static_cast<REAL>(logoY + logoSize / 2);
            const REAL glowR = static_cast<REAL>(sx(56));
            GraphicsPath glowPath;
            glowPath.AddEllipse(glowCx - glowR, glowCy - glowR, glowR * 2.0f, glowR * 2.0f);
            PathGradientBrush glowBrush(&glowPath);
            glowBrush.SetCenterColor(Color(52, 169, 155, 255));
            Color surroundColors[] = { Color(0, 169, 155, 255) };
            INT count = 1;
            glowBrush.SetSurroundColors(surroundColors, &count);
            g.FillPath(&glowBrush, &glowPath);
        }

        // Фоновые пиксели и микро-фигуры в стиле PixelBackdrop сайта
        {
            enum class BgKind { Purple, Gray, Ring, Dash, Plus };
            struct BgPixel { float rx; float ry; float size; int alpha; BgKind kind; };
            static const BgPixel kPixels[] = {
                { 0.04f, 0.14f, 3.0f, 58, BgKind::Purple },
                { 0.14f, 0.86f, 2.0f, 48, BgKind::Purple },
                { 0.22f, 0.10f, 2.0f, 44, BgKind::Gray   },
                { 0.34f, 0.07f, 3.0f, 52, BgKind::Purple },
                { 0.48f, 0.11f, 4.0f, 36, BgKind::Ring   },
                { 0.62f, 0.08f, 2.0f, 46, BgKind::Purple },
                { 0.78f, 0.14f, 3.0f, 42, BgKind::Gray   },
                { 0.86f, 0.22f, 2.0f, 56, BgKind::Purple },
                { 0.94f, 0.38f, 3.0f, 48, BgKind::Purple },
                { 0.91f, 0.56f, 6.0f, 42, BgKind::Dash   },
                { 0.89f, 0.88f, 3.0f, 50, BgKind::Purple },
                { 0.74f, 0.64f, 2.0f, 40, BgKind::Gray   },
                { 0.56f, 0.61f, 3.0f, 44, BgKind::Purple },
                { 0.19f, 0.58f, 5.0f, 38, BgKind::Plus   },
                { 0.06f, 0.76f, 3.0f, 46, BgKind::Gray   },
                { 0.42f, 0.92f, 2.0f, 48, BgKind::Purple },
            };

            auto prevSmooth = g.GetSmoothingMode();
            g.SetSmoothingMode(SmoothingModeNone);
            for (const auto& p : kPixels) {
                REAL px = std::round(p.rx * static_cast<REAL>(w));
                REAL py = std::round(p.ry * static_cast<REAL>(h));
                REAL ps = std::max(1.0f, std::round(p.size * g_ctx.dpiScale));
                Color c = (p.kind == BgKind::Gray)
                    ? Color(p.alpha, 141, 139, 163)
                    : Color(p.alpha, 169, 155, 255);

                if (p.kind == BgKind::Ring) {
                    Pen rp(c, std::max(1.0f, g_ctx.dpiScale));
                    g.DrawRectangle(&rp, px, py, ps, ps);
                } else if (p.kind == BgKind::Dash) {
                    SolidBrush db(c);
                    g.FillRectangle(&db, px, py, ps, std::max(1.0f, std::round(2.0f * g_ctx.dpiScale)));
                } else if (p.kind == BgKind::Plus) {
                    SolidBrush pb(c);
                    REAL th = std::max(1.0f, std::round(1.5f * g_ctx.dpiScale));
                    g.FillRectangle(&pb, px, py + (ps - th) * 0.5f, ps, th);
                    g.FillRectangle(&pb, px + (ps - th) * 0.5f, py, th, ps);
                } else {
                    SolidBrush sb(c);
                    g.FillRectangle(&sb, px, py, ps, ps);
                }
            }
            g.SetSmoothingMode(prevSmooth);
        }

        // Тонкая чёткая внутренняя рамка (#252536)
        {
            Pen framePen(Color(255, 42, 42, 62), 1.0f);
            g.DrawRectangle(&framePen, 0.5f, 0.5f, static_cast<REAL>(w - 1), static_cast<REAL>(h - 1));
        }

        // 2. Крестик закрытия в правом верхнем углу
        if (!g_ctx.installing) {
            RectF rfClose = toRectF(g_ctx.rcClose);
            if (g_ctx.hover == HitTarget::Close) {
                GraphicsPath cp;
                addRoundedRect(cp, rfClose, static_cast<REAL>(sx(6)));
                SolidBrush hb(Color(255, 34, 34, 50));
                g.FillPath(&hb, &cp);
            }
            Pen xPen(
                g_ctx.hover == HitTarget::Close ? Color(255, 236, 235, 245) : Color(255, 141, 139, 163),
                std::max(1.2f, 1.3f * g_ctx.dpiScale)
            );
            REAL pad = static_cast<REAL>(sx(9));
            g.DrawLine(&xPen, rfClose.X + pad, rfClose.Y + pad, rfClose.X + rfClose.Width - pad, rfClose.Y + rfClose.Height - pad);
            g.DrawLine(&xPen, rfClose.X + rfClose.Width - pad, rfClose.Y + pad, rfClose.X + pad, rfClose.Y + rfClose.Height - pad);
        }

        // 3. Логотип EQPlus слева
        if (g_ctx.logoImg) {
            g.DrawImage(g_ctx.logoImg, logoX, logoY, logoSize, logoSize);
        } else {
            GraphicsPath lp;
            addRoundedRect(lp, RectF(static_cast<REAL>(logoX), static_cast<REAL>(logoY), static_cast<REAL>(logoSize), static_cast<REAL>(logoSize)), static_cast<REAL>(sx(10)));
            SolidBrush lb(Color(255, 169, 155, 255));
            g.FillPath(&lb, &lp);
        }

        // 4. Встроенный шрифт Montserrat (как на сайте и в приложении; fallback — Segoe UI)
        FontFamily fallbackFam(L"Segoe UI");
        FontFamily* medFam = g_ctx.famMed ? g_ctx.famMed : &fallbackFam;
        FontFamily* boldFam = g_ctx.famBold ? g_ctx.famBold : &fallbackFam;
        FontStyle boldStyle = g_ctx.famBold ? FontStyleRegular : FontStyleBold;
        Font titleFont(boldFam, 17.5f * g_ctx.dpiScale, boldStyle, UnitPixel);
        Font labelFont(medFam, 12.0f * g_ctx.dpiScale, FontStyleRegular, UnitPixel);
        Font pathFont(medFam, 12.0f * g_ctx.dpiScale, FontStyleRegular, UnitPixel);
        Font btnFont(boldFam, 12.5f * g_ctx.dpiScale, boldStyle, UnitPixel);
        Font btnSecFont(boldFam, 12.0f * g_ctx.dpiScale, boldStyle, UnitPixel);

        SolidBrush fgBrush(Color(255, 236, 235, 245));    // #ECEBF5
        SolidBrush mutedBrush(Color(255, 141, 139, 163)); // #8D8BA3
        SolidBrush pathBrush(Color(255, 168, 166, 192));
        SolidBrush errBrush(Color(255, 248, 113, 113));

        const REAL textX = static_cast<REAL>(sx(96));
        const REAL textW = static_cast<REAL>(w - sx(96) - sx(40));

        StringFormat leftFmt;
        leftFmt.SetAlignment(StringAlignmentNear);
        leftFmt.SetLineAlignment(StringAlignmentNear);
        leftFmt.SetTrimming(StringTrimmingEllipsisCharacter);
        leftFmt.SetFormatFlags(StringFormatFlagsNoWrap);

        StringFormat pathFmt;
        pathFmt.SetAlignment(StringAlignmentNear);
        pathFmt.SetLineAlignment(StringAlignmentNear);
        pathFmt.SetTrimming(StringTrimmingEllipsisPath);
        pathFmt.SetFormatFlags(StringFormatFlagsNoWrap);

        if (!g_ctx.installing) {
            std::wstring title;
            const wchar_t* primaryLabel = tr(L"Установить", L"Install");
            switch (g_ctx.mode) {
                case InstallMode::Upgrade:
                    title = g_ctx.isRu
                        ? (L"Обновить EQPlus до " + g_ctx.version + L"?")
                        : (L"Update EQPlus to " + g_ctx.version + L"?");
                    primaryLabel = tr(L"Обновить", L"Update");
                    break;
                case InstallMode::Reinstall:
                    title = g_ctx.isRu
                        ? (L"EQPlus " + g_ctx.version + L" уже установлен")
                        : (L"EQPlus " + g_ctx.version + L" is already installed");
                    primaryLabel = tr(L"Переустановить", L"Reinstall");
                    break;
                case InstallMode::Downgrade:
                    title = g_ctx.isRu
                        ? (L"Установлен EQPlus " + g_ctx.installedVersion + L" (новее)")
                        : (L"EQPlus " + g_ctx.installedVersion + L" is installed (newer)");
                    primaryLabel = tr(L"Заменить", L"Replace");
                    break;
                default:
                    title = g_ctx.isRu
                        ? (L"Установить EQPlus by RBS " + g_ctx.version + L"?")
                        : (L"Install EQPlus by RBS " + g_ctx.version + L"?");
                    primaryLabel = tr(L"Установить", L"Install");
                    break;
            }
            g.DrawString(title.c_str(), -1, &titleFont, RectF(textX, static_cast<REAL>(sx(28)), textW, static_cast<REAL>(sx(28))), &leftFmt, &fgBrush);

            g.DrawString(
                g_ctx.mode == InstallMode::Fresh
                    ? tr(L"Папка:", L"Folder:")
                    : tr(L"Текущая папка (настройки сохранятся):", L"Current folder (settings will be kept):"),
                -1, &labelFont, RectF(textX, static_cast<REAL>(sx(63)), textW + sx(18), static_cast<REAL>(sx(20))), &leftFmt, &mutedBrush
            );
            g.DrawString(g_ctx.installDir.c_str(), -1, &pathFont, RectF(textX, static_cast<REAL>(sx(84)), textW + sx(18), static_cast<REAL>(sx(22))), &pathFmt, &pathBrush);

            if (g_ctx.failed && !g_ctx.errorText.empty()) {
                g.DrawString(g_ctx.errorText.c_str(), -1, &labelFont, RectF(textX, static_cast<REAL>(sx(105)), textW + sx(18), static_cast<REAL>(sx(18))), &leftFmt, &errBrush);
            }

            drawButton(
                g, g_ctx.rcInstall, primaryLabel, true,
                g_ctx.hover == HitTarget::Install, g_ctx.pressed == HitTarget::Install, btnFont
            );
            drawButton(
                g, g_ctx.rcBrowse, tr(L"Выбрать папку", L"Choose folder"), false,
                g_ctx.hover == HitTarget::Browse, g_ctx.pressed == HitTarget::Browse, btnSecFont
            );
            drawButton(
                g, g_ctx.rcCancel, tr(L"Отмена", L"Cancel"), false,
                g_ctx.hover == HitTarget::Cancel, g_ctx.pressed == HitTarget::Cancel, btnSecFont
            );
        } else {
            std::wstring title = g_ctx.isRu
                ? (L"Установка EQPlus by RBS " + g_ctx.version + L"...")
                : (L"Installing EQPlus by RBS " + g_ctx.version + L"...");
            g.DrawString(title.c_str(), -1, &titleFont, RectF(textX, static_cast<REAL>(sx(34)), textW + sx(20), static_cast<REAL>(sx(30))), &leftFmt, &fgBrush);

            g.DrawString(
                tr(L"Распаковка файлов и настройка системного модуля...", L"Extracting files and configuring system module..."),
                -1, &labelFont, RectF(textX, static_cast<REAL>(sx(72)), textW + sx(20), static_cast<REAL>(sx(22))), &leftFmt, &mutedBrush
            );
            g.DrawString(g_ctx.installDir.c_str(), -1, &pathFont, RectF(textX, static_cast<REAL>(sx(96)), textW + sx(20), static_cast<REAL>(sx(22))), &pathFmt, &pathBrush);

            // Плавный лавандовый прогресс-бар
            RectF track(textX, static_cast<REAL>(sx(138)), static_cast<REAL>(sx(382)), static_cast<REAL>(sx(8)));
            GraphicsPath trackPath;
            addRoundedRect(trackPath, track, static_cast<REAL>(sx(4)));
            SolidBrush trackBrush(Color(255, 28, 28, 42));
            g.FillPath(&trackBrush, &trackPath);

            g.SetClip(&trackPath);
            REAL barW = track.Width * 0.34f;
            REAL pos = std::fmod(g_ctx.animPhase, 1.4f) - 0.34f;
            RectF pill(track.X + pos * track.Width, track.Y, barW, track.Height);
            GraphicsPath pillPath;
            addRoundedRect(pillPath, pill, static_cast<REAL>(sx(4)));
            LinearGradientBrush pillBrush(
                PointF(pill.X, pill.Y),
                PointF(pill.X + pill.Width, pill.Y),
                Color(255, 91, 75, 196),
                Color(255, 184, 172, 255)
            );
            g.FillPath(&pillBrush, &pillPath);
            g.ResetClip();
        }
    }

    BitBlt(hdc, 0, 0, w, h, memDC, 0, 0, SRCCOPY);
    SelectObject(memDC, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDC);
    EndPaint(hwnd, &ps);
}

static void startInstallation(HWND hwnd) {
    if (g_ctx.installing) return;
    g_ctx.installing = true;
    g_ctx.failed = false;
    g_ctx.errorText.clear();
    g_ctx.hover = HitTarget::None;
    g_ctx.pressed = HitTarget::None;
    g_ctx.animPhase = 0.0f;
    SetTimer(hwnd, TIMER_ANIM, 16, nullptr);
    InvalidateRect(hwnd, nullptr, FALSE);

    HANDLE hThread = CreateThread(nullptr, 0, installWorkerThread, nullptr, 0, nullptr);
    if (hThread) {
        CloseHandle(hThread);
    }
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE: {
            g_ctx.hwnd = hwnd;
            UINT dpi = GetDpiForWindow(hwnd);
            g_ctx.dpiScale = (dpi > 0) ? (static_cast<float>(dpi) / 96.0f) : 1.0f;
            updateLayoutRects();

            // Нативное скругление углов и тёмная граница Windows 11
            DWORD cornerPref = DWMWCP_ROUND;
            DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &cornerPref, sizeof(cornerPref));
            COLORREF borderCol = RGB(42, 42, 62);
            DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &borderCol, sizeof(borderCol));
            return 0;
        }

        case WM_PAINT:
            paintWindow(hwnd);
            return 0;

        case WM_ERASEBKGND:
            return 1;

        case WM_TIMER:
            if (wParam == TIMER_ANIM && g_ctx.installing) {
                g_ctx.animPhase += 0.025f;
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;

        case WM_MOUSEMOVE: {
            POINT pt{ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
            HitTarget h = hitTest(pt);
            if (h != g_ctx.hover) {
                g_ctx.hover = h;
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            TRACKMOUSEEVENT tme{ sizeof(tme), TME_LEAVE, hwnd, 0 };
            TrackMouseEvent(&tme);
            return 0;
        }

        case WM_MOUSELEAVE:
            if (g_ctx.hover != HitTarget::None) {
                g_ctx.hover = HitTarget::None;
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;

        case WM_SETCURSOR: {
            if (LOWORD(lParam) == HTCLIENT) {
                POINT pt{};
                GetCursorPos(&pt);
                ScreenToClient(hwnd, &pt);
                bool clickable = hitTest(pt) != HitTarget::None;
                SetCursor(LoadCursorW(nullptr, clickable ? IDC_HAND : IDC_ARROW));
                return TRUE;
            }
            break;
        }

        case WM_LBUTTONDOWN: {
            POINT pt{ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
            HitTarget h = hitTest(pt);
            if (h == HitTarget::None) {
                // Перетаскивание окна за любую свободную область
                ReleaseCapture();
                SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
                return 0;
            }
            g_ctx.pressed = h;
            SetCapture(hwnd);
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        }

        case WM_LBUTTONUP: {
            if (GetCapture() == hwnd) {
                ReleaseCapture();
            }
            POINT pt{ GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam) };
            HitTarget releasedOn = hitTest(pt);
            HitTarget wasPressed = g_ctx.pressed;
            g_ctx.pressed = HitTarget::None;
            InvalidateRect(hwnd, nullptr, FALSE);

            if (releasedOn == wasPressed && !g_ctx.installing) {
                switch (releasedOn) {
                    case HitTarget::Close:
                    case HitTarget::Cancel:
                        DestroyWindow(hwnd);
                        break;
                    case HitTarget::Browse:
                        pickInstallFolder(hwnd);
                        break;
                    case HitTarget::Install:
                        startInstallation(hwnd);
                        break;
                    default:
                        break;
                }
            }
            return 0;
        }

        case WM_KEYDOWN:
            if (!g_ctx.installing) {
                if (wParam == VK_ESCAPE) {
                    DestroyWindow(hwnd);
                    return 0;
                }
                if (wParam == VK_RETURN) {
                    startInstallation(hwnd);
                    return 0;
                }
            }
            return 0;

        case WM_INSTALL_DONE: {
            KillTimer(hwnd, TIMER_ANIM);
            DWORD code = static_cast<DWORD>(wParam);
            if (code == 0) {
                DestroyWindow(hwnd);
            } else {
                g_ctx.installing = false;
                g_ctx.failed = true;
                g_ctx.errorText = (code == ERROR_CANCELLED)
                    ? tr(L"Установка отменена пользователем.", L"Installation cancelled by user.")
                    : (g_ctx.isRu
                        ? (L"Ошибка установки (код " + std::to_wstring(code) + L"). Попробуйте другую папку.")
                        : (L"Installation failed (code " + std::to_wstring(code) + L"). Try a different folder."));
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;
        }

        case WM_DESTROY:
            KillTimer(hwnd, TIMER_ANIM);
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, PWSTR lpCmdLine, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);

    // Если запущен с /S или --silent — проксируем тихую установку без показа UI
    std::wstring cmd(lpCmdLine ? lpCmdLine : L"");
    if (cmd.find(L"/S") != std::wstring::npos || cmd.find(L"/s") != std::wstring::npos || cmd.find(L"--silent") != std::wstring::npos) {
        DWORD code = runEmbeddedInstaller(L"", true);
        CoUninitialize();
        return static_cast<int>(code);
    }

    // Автоопределение языка интерфейса Windows (русский -> RU, все остальные -> EN).
    // Поддерживаются флаги --en / --ru для ручной проверки.
    if (cmd.find(L"--en") != std::wstring::npos) {
        g_ctx.isRu = false;
    } else if (cmd.find(L"--ru") != std::wstring::npos) {
        g_ctx.isRu = true;
    } else {
        LANGID langId = GetUserDefaultUILanguage();
        g_ctx.isRu = (PRIMARYLANGID(langId) == LANG_RUSSIAN);
    }

    GdiplusStartupInput gdiInput;
    ULONG_PTR gdiToken = 0;
    GdiplusStartup(&gdiToken, &gdiInput, nullptr);

    detectExistingInstallation();
    g_ctx.logoImg = loadPngFromResource(hInst, IDR_LOGO_PNG);
    loadFontFromResource(hInst, IDR_FONT_MEDIUM, g_ctx.pfcMed, g_ctx.famMed);
    loadFontFromResource(hInst, IDR_FONT_BOLD, g_ctx.pfcBold, g_ctx.famBold);

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW | CS_DROPSHADOW;
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(IDI_APP_ICON));
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.lpszClassName = L"EQPlusInstallerWindow";
    RegisterClassExW(&wc);

    // Вычисляем DPI активного монитора, чтобы сразу отцентрировать окно правильного размера
    POINT cursor{};
    GetCursorPos(&cursor);
    HMONITOR hMon = MonitorFromPoint(cursor, MONITOR_DEFAULTTOPRIMARY);
    MONITORINFO mi{ sizeof(mi) };
    GetMonitorInfoW(hMon, &mi);

    HDC screenDC = GetDC(nullptr);
    float initScale = static_cast<float>(GetDeviceCaps(screenDC, LOGPIXELSX)) / 96.0f;
    ReleaseDC(nullptr, screenDC);
    if (initScale < 0.75f || initScale > 4.0f) initScale = 1.0f;

    int winW = static_cast<int>(std::lround(LOGICAL_W * initScale));
    int winH = static_cast<int>(std::lround(LOGICAL_H * initScale));
    int posX = mi.rcWork.left + ((mi.rcWork.right - mi.rcWork.left) - winW) / 2;
    int posY = mi.rcWork.top + ((mi.rcWork.bottom - mi.rcWork.top) - winH) / 2;

    HWND hwnd = CreateWindowExW(
        WS_EX_APPWINDOW,
        wc.lpszClassName,
        tr(L"Установка EQPlus by RBS", L"Install EQPlus by RBS"),
        WS_POPUP | WS_CLIPCHILDREN,
        posX, posY, winW, winH,
        nullptr, nullptr, hInst, nullptr
    );

    if (hwnd) {
        ShowWindow(hwnd, SW_SHOWNORMAL);
        UpdateWindow(hwnd);

        MSG msg{};
        while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    if (g_ctx.logoImg) {
        delete g_ctx.logoImg;
        g_ctx.logoImg = nullptr;
    }
    delete g_ctx.famMed;  g_ctx.famMed = nullptr;
    delete g_ctx.pfcMed;  g_ctx.pfcMed = nullptr;
    delete g_ctx.famBold; g_ctx.famBold = nullptr;
    delete g_ctx.pfcBold; g_ctx.pfcBold = nullptr;
    GdiplusShutdown(gdiToken);
    CoUninitialize();
    return 0;
}
