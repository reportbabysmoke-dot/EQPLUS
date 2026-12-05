#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <unknwn.h>
#include <objbase.h>
#include <initguid.h>
#include <mmreg.h>
#include <ks.h>
#include <ksmedia.h>
#include <AudioEngineBaseAPO.h>
#include <atomic>
#include <cstring>
#include <cstdint>

// Unique CLSID for EQPLUS Audio Processing Object:
// {E9A15C10-4D2B-4E8A-9F71-52B8E0742026}
DEFINE_GUID(CLSID_EQPlusAPO,
    0xe9a15c10, 0x4d2b, 0x4e8a, 0x9f, 0x71, 0x52, 0xb8, 0xe0, 0x74, 0x20, 0x26);

static const wchar_t* LIVE_CONFIG_PATH = L"C:\\ProgramData\\EQPLUS\\live_dsp.bin";
static const wchar_t* HEARTBEAT_PATH   = L"C:\\ProgramData\\EQPLUS\\apo_status.bin";
static const wchar_t* TRACE_LOG_PATH   = L"C:\\ProgramData\\EQPLUS\\apo_trace.log";

static void appendTrace(const char* msg) {
    HANDLE hFile = CreateFileW(
        TRACE_LOG_PATH,
        FILE_APPEND_DATA,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        nullptr,
        OPEN_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        nullptr
    );
    if (hFile == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    WriteFile(hFile, msg, static_cast<DWORD>(std::strlen(msg)), &written, nullptr);
    WriteFile(hFile, "\r\n", 2, &written, nullptr);
    CloseHandle(hFile);
}

static const uint32_t LIVE_DSP_MAGIC   = 0x45515031u; // "EQP1"
static const uint32_t APO_STATUS_MAGIC = 0x45515331u; // "EQS1"

struct LiveDspConfig {
    uint32_t magic;
    uint32_t version;
    uint32_t enabled;
    uint32_t limiter_enabled;
    float bands[10];
    float bass;
    float clarity;
    float treble;
    float output_gain_db;
};
static_assert(sizeof(LiveDspConfig) == 72, "LiveDspConfig ABI mismatch");

struct ApoHeartbeat {
    uint32_t magic;
    uint32_t sample_rate;
    uint32_t channels;
    uint32_t _pad;
    uint64_t frames_processed;
    uint64_t last_tick_ms;
};
static_assert(sizeof(ApoHeartbeat) == 32, "ApoHeartbeat ABI mismatch");

// Rust staticlib FFI (`crates/eqplus-apo/src/lib.rs`)
struct EqPlusApoHandle;
extern "C" {
    EqPlusApoHandle* eqplus_dsp_create(float sample_rate, uint32_t channels);
    void eqplus_dsp_destroy(EqPlusApoHandle* handle);
    void eqplus_dsp_update(EqPlusApoHandle* handle, const LiveDspConfig* cfg);
    void eqplus_dsp_process(EqPlusApoHandle* handle, float* samples, uint32_t frames, uint32_t channels);
}

static std::atomic<long> g_dllRefCount{0};

static const GUID g_apoInterfaces[5] = {
    __uuidof(IAudioProcessingObject),
    __uuidof(IAudioProcessingObjectRT),
    __uuidof(IAudioProcessingObjectConfiguration),
    __uuidof(IAudioSystemEffects),
    __uuidof(IAudioSystemEffects2),
};

static APO_REG_PROPERTIES g_regProps = {
    CLSID_EQPlusAPO,
    static_cast<APO_FLAG>(
        APO_FLAG_INPLACE |
        APO_FLAG_SAMPLESPERFRAME_MUST_MATCH |
        APO_FLAG_FRAMESPERSECOND_MUST_MATCH |
        APO_FLAG_BITSPERSAMPLE_MUST_MATCH
    ),
    L"EQPLUS Audio Processing Object",
    L"Copyright (c) EQPLUS",
    1,
    0,
    1,
    1,
    1,
    1,
    0xFFFFFFFF,
    5,
    { __uuidof(IAudioProcessingObject) }
};

class EQPlusAPO final
    : public IAudioProcessingObject
    , public IAudioProcessingObjectRT
    , public IAudioProcessingObjectConfiguration
    , public IAudioSystemEffects2
{
public:
    EQPlusAPO()
        : m_refCount(1)
        , m_bIsInitialized(false)
        , m_bIsLocked(false)
        , m_dsp(nullptr)
        , m_sampleRate(48000.0f)
        , m_channels(2)
        , m_lastVersion(0)
        , m_lastConfigPollMs(0)
        , m_lastHeartbeatMs(0)
        , m_framesProcessed(0)
    {
        g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
    }

    ~EQPlusAPO() {
        if (m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = nullptr;
        }
        g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
    }

    // IUnknown
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;

        if (riid == IID_IUnknown || riid == __uuidof(IAudioProcessingObject)) {
            *ppv = static_cast<IAudioProcessingObject*>(this);
        } else if (riid == __uuidof(IAudioProcessingObjectRT)) {
            *ppv = static_cast<IAudioProcessingObjectRT*>(this);
        } else if (riid == __uuidof(IAudioProcessingObjectConfiguration)) {
            *ppv = static_cast<IAudioProcessingObjectConfiguration*>(this);
        } else if (riid == __uuidof(IAudioSystemEffects)) {
            *ppv = static_cast<IAudioSystemEffects*>(this);
        } else if (riid == __uuidof(IAudioSystemEffects2)) {
            *ppv = static_cast<IAudioSystemEffects2*>(this);
        } else {
            return E_NOINTERFACE;
        }
        AddRef();
        return S_OK;
    }

    STDMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(m_refCount.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    STDMETHODIMP_(ULONG) Release() override {
        ULONG remaining = static_cast<ULONG>(m_refCount.fetch_sub(1, std::memory_order_acq_rel) - 1);
        if (remaining == 0) {
            delete this;
        }
        return remaining;
    }

    // IAudioProcessingObject
    STDMETHODIMP Reset() override {
        if (m_bIsLocked && m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = eqplus_dsp_create(m_sampleRate, m_channels);
            m_lastVersion = 0;
            pollLiveConfig(true);
        }
        return S_OK;
    }

    STDMETHODIMP GetLatency(HNSTIME* pTime) override {
        if (!pTime) return E_POINTER;
        *pTime = 0;
        return S_OK;
    }

    STDMETHODIMP GetRegistrationProperties(APO_REG_PROPERTIES** ppRegProps) override {
        if (!ppRegProps) return E_POINTER;
        *ppRegProps = nullptr;
        const size_t totalSize = sizeof(APO_REG_PROPERTIES) + 4 * sizeof(GUID);
        auto* props = static_cast<APO_REG_PROPERTIES*>(CoTaskMemAlloc(totalSize));
        if (!props) return E_OUTOFMEMORY;
        std::memcpy(props, &g_regProps, sizeof(APO_REG_PROPERTIES));
        props->u32NumAPOInterfaces = 5;
        for (size_t i = 0; i < 5; ++i) {
            props->iidAPOInterfaceList[i] = g_apoInterfaces[i];
        }
        *ppRegProps = props;
        return S_OK;
    }

    STDMETHODIMP Initialize(UINT32 cbDataSize, BYTE* pbyData) override {
        appendTrace("Initialize called");
        if (cbDataSize >= sizeof(APOInitBaseStruct) && pbyData != nullptr) {
            auto* initBase = reinterpret_cast<APOInitBaseStruct*>(pbyData);
            if (initBase->clsid != CLSID_EQPlusAPO) {
                appendTrace("Initialize: CLSID mismatch");
                return APOERR_INVALID_APO_CLSID;
            }
        }
        m_bIsInitialized = true;
        return S_OK;
    }

    STDMETHODIMP IsInputFormatSupported(
        IAudioMediaType* pOutputFormat,
        IAudioMediaType* pRequestedInputFormat,
        IAudioMediaType** ppSupportedInputFormat) override
    {
        return validateFormat(pOutputFormat, pRequestedInputFormat, ppSupportedInputFormat);
    }

    STDMETHODIMP IsOutputFormatSupported(
        IAudioMediaType* pInputFormat,
        IAudioMediaType* pRequestedOutputFormat,
        IAudioMediaType** ppSupportedOutputFormat) override
    {
        return validateFormat(pInputFormat, pRequestedOutputFormat, ppSupportedOutputFormat);
    }

    STDMETHODIMP GetInputChannelCount(UINT32* pu32ChannelCount) override {
        if (!pu32ChannelCount) return E_POINTER;
        if (!m_bIsLocked) return APOERR_NOT_INITIALIZED;
        *pu32ChannelCount = m_channels;
        return S_OK;
    }

    // IAudioProcessingObjectConfiguration
    STDMETHODIMP LockForProcess(
        UINT32 u32NumInputConnections,
        APO_CONNECTION_DESCRIPTOR** ppInputConnections,
        UINT32 u32NumOutputConnections,
        APO_CONNECTION_DESCRIPTOR** ppOutputConnections) override
    {
        if (m_bIsLocked) return APOERR_ALREADY_UNLOCKED;
        if (u32NumInputConnections != 1 || u32NumOutputConnections != 1 ||
            !ppInputConnections || !ppOutputConnections ||
            !ppInputConnections[0] || !ppOutputConnections[0])
        {
            return E_INVALIDARG;
        }

        UNCOMPRESSEDAUDIOFORMAT inFmt{};
        if (!ppInputConnections[0]->pFormat ||
            FAILED(ppInputConnections[0]->pFormat->GetUncompressedAudioFormat(&inFmt)))
        {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        m_sampleRate = inFmt.fFramesPerSecond;
        m_channels   = inFmt.dwSamplesPerFrame;
        if (m_sampleRate < 8000.0f) m_sampleRate = 48000.0f;
        if (m_channels == 0 || m_channels > 8) m_channels = 2;

        if (m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = nullptr;
        }
        m_dsp = eqplus_dsp_create(m_sampleRate, m_channels);
        m_lastVersion = 0;
        m_lastConfigPollMs = 0;
        m_bIsLocked = true;
        pollLiveConfig(true);
        writeHeartbeat(GetTickCount64());
        appendTrace("LockForProcess succeeded");
        return S_OK;
    }

    STDMETHODIMP UnlockForProcess() override {
        m_bIsLocked = false;
        if (m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = nullptr;
        }
        return S_OK;
    }

    // IAudioProcessingObjectRT
    STDMETHODIMP_(UINT32) CalcInputFrames(UINT32 u32OutputFrameCount) override {
        return u32OutputFrameCount;
    }

    STDMETHODIMP_(UINT32) CalcOutputFrames(UINT32 u32InputFrameCount) override {
        return u32InputFrameCount;
    }

    STDMETHODIMP_(void) APOProcess(
        UINT32 u32NumInputConnections,
        APO_CONNECTION_PROPERTY** ppInputConnections,
        UINT32 u32NumOutputConnections,
        APO_CONNECTION_PROPERTY** ppOutputConnections) override
    {
        if (u32NumInputConnections == 0 || u32NumOutputConnections == 0 ||
            !ppInputConnections || !ppOutputConnections ||
            !ppInputConnections[0] || !ppOutputConnections[0])
        {
            return;
        }

        auto* inConn  = ppInputConnections[0];
        auto* outConn = ppOutputConnections[0];
        const UINT32 frames = inConn->u32ValidFrameCount;
        outConn->u32ValidFrameCount = frames;

        const uint64_t nowMs = GetTickCount64();
        if (nowMs - m_lastConfigPollMs >= 30) {
            m_lastConfigPollMs = nowMs;
            pollLiveConfig(false);
        }

        if (inConn->u32BufferFlags == BUFFER_SILENT || frames == 0) {
            outConn->u32BufferFlags = BUFFER_SILENT;
            if (outConn->pBuffer && frames > 0) {
                std::memset(
                    reinterpret_cast<void*>(outConn->pBuffer),
                    0,
                    static_cast<size_t>(frames) * m_channels * sizeof(float)
                );
            }
            if (nowMs - m_lastHeartbeatMs >= 1000) {
                m_lastHeartbeatMs = nowMs;
                writeHeartbeat(nowMs);
            }
            return;
        }

        outConn->u32BufferFlags = BUFFER_VALID;
        float* inBuf  = reinterpret_cast<float*>(inConn->pBuffer);
        float* outBuf = reinterpret_cast<float*>(outConn->pBuffer);
        if (!inBuf || !outBuf) return;

        if (inBuf != outBuf) {
            std::memcpy(outBuf, inBuf, static_cast<size_t>(frames) * m_channels * sizeof(float));
        }

        if (m_dsp) {
            eqplus_dsp_process(m_dsp, outBuf, frames, m_channels);
        }

        m_framesProcessed += frames;
        if (nowMs - m_lastHeartbeatMs >= 1000) {
            m_lastHeartbeatMs = nowMs;
            writeHeartbeat(nowMs);
        }
    }

    // IAudioSystemEffects2
    STDMETHODIMP GetEffectsList(LPGUID* ppEffectsIds, UINT* pcEffects, HANDLE /*Event*/) override {
        if (!ppEffectsIds || !pcEffects) return E_POINTER;
        *ppEffectsIds = nullptr;
        *pcEffects = 0;

        GUID* list = static_cast<GUID*>(CoTaskMemAlloc(sizeof(GUID)));
        if (!list) return E_OUTOFMEMORY;
        list[0] = AUDIO_EFFECT_TYPE_EQUALIZER;
        *ppEffectsIds = list;
        *pcEffects = 1;
        return S_OK;
    }

private:
    HRESULT validateFormat(
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedFormat,
        IAudioMediaType** ppSupportedFormat)
    {
        if (!pRequestedFormat) return E_POINTER;
        UNCOMPRESSEDAUDIOFORMAT reqFmt{};
        if (FAILED(pRequestedFormat->GetUncompressedAudioFormat(&reqFmt))) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        if (reqFmt.guidFormatType != KSDATAFORMAT_SUBTYPE_IEEE_FLOAT ||
            reqFmt.dwBytesPerSampleContainer != 4 ||
            reqFmt.dwValidBitsPerSample != 32 ||
            reqFmt.dwSamplesPerFrame == 0 ||
            reqFmt.dwSamplesPerFrame > 8)
        {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        if (pOppositeFormat) {
            UNCOMPRESSEDAUDIOFORMAT oppFmt{};
            if (SUCCEEDED(pOppositeFormat->GetUncompressedAudioFormat(&oppFmt))) {
                if (oppFmt.dwSamplesPerFrame != reqFmt.dwSamplesPerFrame ||
                    oppFmt.fFramesPerSecond != reqFmt.fFramesPerSecond ||
                    oppFmt.guidFormatType != reqFmt.guidFormatType)
                {
                    return APOERR_FORMAT_NOT_SUPPORTED;
                }
            }
        }

        if (ppSupportedFormat) {
            *ppSupportedFormat = pRequestedFormat;
            pRequestedFormat->AddRef();
        }
        return S_OK;
    }

    void pollLiveConfig(bool force) {
        if (!m_dsp) return;
        HANDLE hFile = CreateFileW(
            LIVE_CONFIG_PATH,
            GENERIC_READ,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            nullptr,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            nullptr
        );
        if (hFile == INVALID_HANDLE_VALUE) return;

        LiveDspConfig cfg{};
        DWORD bytesRead = 0;
        BOOL ok = ReadFile(hFile, &cfg, sizeof(cfg), &bytesRead, nullptr);
        CloseHandle(hFile);

        if (ok && bytesRead == sizeof(cfg) && cfg.magic == LIVE_DSP_MAGIC) {
            if (force || cfg.version != m_lastVersion) {
                m_lastVersion = cfg.version;
                eqplus_dsp_update(m_dsp, &cfg);
            }
        }
    }

    void writeHeartbeat(uint64_t nowMs) {
        HANDLE hFile = CreateFileW(
            HEARTBEAT_PATH,
            GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            nullptr,
            CREATE_ALWAYS,
            FILE_ATTRIBUTE_NORMAL,
            nullptr
        );
        if (hFile == INVALID_HANDLE_VALUE) return;

        ApoHeartbeat hb{};
        hb.magic = APO_STATUS_MAGIC;
        hb.sample_rate = static_cast<uint32_t>(m_sampleRate);
        hb.channels = m_channels;
        hb.frames_processed = m_framesProcessed;
        hb.last_tick_ms = nowMs;

        DWORD written = 0;
        WriteFile(hFile, &hb, sizeof(hb), &written, nullptr);
        CloseHandle(hFile);
    }

    std::atomic<long> m_refCount;
    bool              m_bIsInitialized;
    bool              m_bIsLocked;
    EqPlusApoHandle*  m_dsp;
    float             m_sampleRate;
    uint32_t          m_channels;
    uint32_t          m_lastVersion;
    uint64_t          m_lastConfigPollMs;
    uint64_t          m_lastHeartbeatMs;
    uint64_t          m_framesProcessed;
};

class EQPlusClassFactory final : public IClassFactory {
public:
    EQPlusClassFactory() : m_refCount(1) {
        g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
    }
    ~EQPlusClassFactory() {
        g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
    }

    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (riid == IID_IUnknown || riid == IID_IClassFactory) {
            *ppv = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }

    STDMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(m_refCount.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    STDMETHODIMP_(ULONG) Release() override {
        ULONG remaining = static_cast<ULONG>(m_refCount.fetch_sub(1, std::memory_order_acq_rel) - 1);
        if (remaining == 0) {
            delete this;
        }
        return remaining;
    }

    STDMETHODIMP CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (pUnkOuter != nullptr) return CLASS_E_NOAGGREGATION;

        EQPlusAPO* apo = new (std::nothrow) EQPlusAPO();
        if (!apo) return E_OUTOFMEMORY;

        HRESULT hr = apo->QueryInterface(riid, ppv);
        apo->Release();
        return hr;
    }

    STDMETHODIMP LockServer(BOOL fLock) override {
        if (fLock) {
            g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
        } else {
            g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
        }
        return S_OK;
    }

private:
    std::atomic<long> m_refCount;
};

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ul_reason_for_call, LPVOID /*lpReserved*/) {
    if (ul_reason_for_call == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(hModule);
        appendTrace("DllMain: DLL_PROCESS_ATTACH");
    }
    return TRUE;
}

STDAPI DllCanUnloadNow() {
    return g_dllRefCount.load(std::memory_order_acquire) == 0 ? S_OK : S_FALSE;
}

STDAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (rclsid != CLSID_EQPlusAPO) {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    EQPlusClassFactory* factory = new (std::nothrow) EQPlusClassFactory();
    if (!factory) return E_OUTOFMEMORY;
    HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}
