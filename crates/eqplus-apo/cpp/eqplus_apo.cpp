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
#include <cstdio>
#include <cstring>
#include <cstdint>
#include <vector>

// Уникальный CLSID для объекта обработки звука EQPLUS APO (Вывод / Render):
// {E9A15C10-4D2B-4E8A-9F71-52B8E0742026}
DEFINE_GUID(CLSID_EQPlusAPO,
    0xe9a15c10, 0x4d2b, 0x4e8a, 0x9f, 0x71, 0x52, 0xb8, 0xe0, 0x74, 0x20, 0x26);

// Уникальный CLSID для объекта обработки микрофона EQPLUS Mic APO (Запись / Capture):
// {E9A15C11-4D2B-4E8A-9F71-52B8E0742026}
DEFINE_GUID(CLSID_EQPlusMicAPO,
    0xe9a15c11, 0x4d2b, 0x4e8a, 0x9f, 0x71, 0x52, 0xb8, 0xe0, 0x74, 0x20, 0x26);

static const wchar_t* LIVE_CONFIG_PATH     = L"C:\\ProgramData\\EQPLUS\\live_dsp.bin";
static const wchar_t* LIVE_MIC_CONFIG_PATH = L"C:\\ProgramData\\EQPLUS\\live_mic_dsp.bin";
static const wchar_t* HEARTBEAT_PATH       = L"C:\\ProgramData\\EQPLUS\\apo_status.bin";
static const wchar_t* MIC_HEARTBEAT_PATH   = L"C:\\ProgramData\\EQPLUS\\mic_apo_status.bin";
static const wchar_t* SOUNDBOARD_CLIP_PATH = L"C:\\ProgramData\\EQPLUS\\soundboard_clip.bin";
static const wchar_t* TRACE_LOG_PATH       = L"C:\\ProgramData\\EQPLUS\\apo_trace.log";

static const uint32_t LIVE_DSP_MAGIC   = 0x45515031u; // "EQP1"
static const uint32_t LIVE_MIC_MAGIC   = 0x45514D31u; // "EQM1"
static const uint32_t APO_STATUS_MAGIC = 0x45515331u; // "EQS1"
static const uint32_t SOUNDBOARD_MAGIC = 0x45515342u; // "EQSB"

static void appendTrace(const char* /*msg*/) {
    // Отключено в релизной сборке, чтобы избежать лишнего дискового ввода-вывода внутри audiodg.exe.
}

static void appendTraceGuid(const char* prefix, REFIID riid) {
    char buf[160];
    std::snprintf(
        buf, sizeof(buf),
        "%s {%08lX-%04X-%04X-%02X%02X-%02X%02X%02X%02X%02X%02X}",
        prefix,
        riid.Data1, riid.Data2, riid.Data3,
        riid.Data4[0], riid.Data4[1], riid.Data4[2], riid.Data4[3],
        riid.Data4[4], riid.Data4[5], riid.Data4[6], riid.Data4[7]
    );
    appendTrace(buf);
}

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
    uint32_t mono;
    float balance;
};
static_assert(sizeof(LiveDspConfig) == 80, "LiveDspConfig ABI mismatch");

struct LiveMicDspConfig {
    uint32_t magic;
    uint32_t version;
    uint32_t enabled;
    uint32_t noise_suppression;
    uint32_t echo_cancellation;
    float input_gain_db;
    float gate_threshold_db;
    float compressor;
    float deesser;
    float warmth_db;
    float presence_db;
    float air_db;
    float hpf_hz;
    uint32_t voice_fx_mode;
    uint32_t channel_mode;
    float pitch_semitones;
    float delay_mix;
    float reverb_mix;
    uint32_t _pad1;
    uint32_t _pad2;
};
static_assert(sizeof(LiveMicDspConfig) == 80, "LiveMicDspConfig ABI mismatch");

struct ApoHeartbeat {
    uint32_t magic;
    uint32_t sample_rate;
    uint32_t channels;
    uint32_t _pad;
    uint64_t frames_processed;
    uint64_t last_tick_ms;
};
static_assert(sizeof(ApoHeartbeat) == 32, "ApoHeartbeat ABI mismatch");

struct SoundboardClipHeader {
    uint32_t magic;
    uint32_t trigger_id;
    uint32_t sample_rate;
    uint32_t channels;
    uint32_t frame_count;
    float gain;
    uint32_t stop_flag;
    uint32_t _pad;
};
static_assert(sizeof(SoundboardClipHeader) == 32, "SoundboardClipHeader ABI mismatch");

struct EqPlusApoHandle;
struct EqPlusMicApoHandle;
extern "C" {
    EqPlusApoHandle* eqplus_dsp_create(float sample_rate, uint32_t channels);
    void eqplus_dsp_destroy(EqPlusApoHandle* handle);
    void eqplus_dsp_update(EqPlusApoHandle* handle, const LiveDspConfig* cfg);
    void eqplus_dsp_process(EqPlusApoHandle* handle, float* samples, uint32_t frames, uint32_t channels);

    EqPlusMicApoHandle* eqplus_mic_dsp_create(float sample_rate, uint32_t channels);
    void eqplus_mic_dsp_destroy(EqPlusMicApoHandle* handle);
    void eqplus_mic_dsp_update(EqPlusMicApoHandle* handle, const LiveMicDspConfig* cfg);
    void eqplus_mic_dsp_process(EqPlusMicApoHandle* handle, float* samples, uint32_t frames, uint32_t channels);
    void eqplus_mic_sb_play(EqPlusMicApoHandle* handle, const float* samples, uint32_t frame_count, uint32_t sample_rate, uint32_t channels, float gain);
    void eqplus_mic_sb_stop(EqPlusMicApoHandle* handle);
    uint32_t eqplus_mic_sb_is_playing(EqPlusMicApoHandle* handle);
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

static APO_REG_PROPERTIES g_micRegProps = {
    CLSID_EQPlusMicAPO,
    static_cast<APO_FLAG>(
        APO_FLAG_INPLACE |
        APO_FLAG_SAMPLESPERFRAME_MUST_MATCH |
        APO_FLAG_FRAMESPERSECOND_MUST_MATCH |
        APO_FLAG_BITSPERSAMPLE_MUST_MATCH
    ),
    L"EQPLUS Microphone Processing Object",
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

/// Неделегирующий IUnknown для COM-агрегации (обязательно для Windows audiodg.exe).
struct INonDelegatingUnknown {
    virtual HRESULT STDMETHODCALLTYPE NonDelegatingQueryInterface(REFIID riid, void** ppv) = 0;
    virtual ULONG   STDMETHODCALLTYPE NonDelegatingAddRef() = 0;
    virtual ULONG   STDMETHODCALLTYPE NonDelegatingRelease() = 0;
};

/// Минимальный автономный `IAudioMediaType` для возврата рекомендуемого 32-битного float-формата (`S_FALSE`).
class FloatAudioMediaType final : public IAudioMediaType {
public:
    FloatAudioMediaType(DWORD channels, FLOAT sampleRate, DWORD channelMask)
        : m_refCount(1)
    {
        g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
        std::memset(&m_wfx, 0, sizeof(m_wfx));
        m_wfx.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
        m_wfx.Format.nChannels = static_cast<WORD>(channels);
        m_wfx.Format.nSamplesPerSec = static_cast<DWORD>(sampleRate);
        m_wfx.Format.wBitsPerSample = 32;
        m_wfx.Format.nBlockAlign = static_cast<WORD>(channels * 4);
        m_wfx.Format.nAvgBytesPerSec = m_wfx.Format.nSamplesPerSec * m_wfx.Format.nBlockAlign;
        m_wfx.Format.cbSize = 22;
        m_wfx.Samples.wValidBitsPerSample = 32;
        m_wfx.dwChannelMask = channelMask ? channelMask : (channels == 1 ? SPEAKER_FRONT_CENTER : (SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT));
        m_wfx.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;

        m_uncompressed.guidFormatType = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
        m_uncompressed.dwSamplesPerFrame = channels;
        m_uncompressed.dwBytesPerSampleContainer = 4;
        m_uncompressed.dwValidBitsPerSample = 32;
        m_uncompressed.fFramesPerSecond = sampleRate;
        m_uncompressed.dwChannelMask = m_wfx.dwChannelMask;
    }

    ~FloatAudioMediaType() {
        g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
    }

    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (riid == IID_IUnknown || riid == __uuidof(IAudioMediaType)) {
            *ppv = static_cast<IAudioMediaType*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }

    STDMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(m_refCount.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    STDMETHODIMP_(ULONG) Release() override {
        ULONG rem = static_cast<ULONG>(m_refCount.fetch_sub(1, std::memory_order_acq_rel) - 1);
        if (rem == 0) delete this;
        return rem;
    }

    STDMETHODIMP IsCompressedFormat(BOOL* pfCompressed) override {
        if (!pfCompressed) return E_POINTER;
        *pfCompressed = FALSE;
        return S_OK;
    }

    STDMETHODIMP IsEqual(IAudioMediaType* pOther, DWORD* pdwFlags) override {
        if (!pOther || !pdwFlags) return E_POINTER;
        UNCOMPRESSEDAUDIOFORMAT other{};
        if (FAILED(pOther->GetUncompressedAudioFormat(&other))) {
            *pdwFlags = 0;
            return S_FALSE;
        }
        if (other.guidFormatType == m_uncompressed.guidFormatType &&
            other.dwSamplesPerFrame == m_uncompressed.dwSamplesPerFrame &&
            other.dwBytesPerSampleContainer == m_uncompressed.dwBytesPerSampleContainer &&
            other.dwValidBitsPerSample == m_uncompressed.dwValidBitsPerSample &&
            other.fFramesPerSecond == m_uncompressed.fFramesPerSecond)
        {
            *pdwFlags = AUDIOMEDIATYPE_EQUAL_FORMAT_TYPES | AUDIOMEDIATYPE_EQUAL_FORMAT_DATA | AUDIOMEDIATYPE_EQUAL_FORMAT_USER_DATA;
            return S_OK;
        }
        *pdwFlags = 0;
        return S_FALSE;
    }

    STDMETHODIMP_(const WAVEFORMATEX*) GetAudioFormat() override {
        return reinterpret_cast<const WAVEFORMATEX*>(&m_wfx);
    }

    STDMETHODIMP GetUncompressedAudioFormat(UNCOMPRESSEDAUDIOFORMAT* pFmt) override {
        if (!pFmt) return E_POINTER;
        *pFmt = m_uncompressed;
        return S_OK;
    }

private:
    std::atomic<long>       m_refCount;
    WAVEFORMATEXTENSIBLE    m_wfx;
    UNCOMPRESSEDAUDIOFORMAT m_uncompressed;
};

class EQPlusAPO final
    : public INonDelegatingUnknown
    , public IAudioProcessingObject
    , public IAudioProcessingObjectRT
    , public IAudioProcessingObjectConfiguration
    , public IAudioSystemEffects2
{
public:
    explicit EQPlusAPO(IUnknown* pUnkOuter, bool isMic)
        : m_refCount(1)
        , m_pUnkOuter(pUnkOuter ? pUnkOuter : reinterpret_cast<IUnknown*>(static_cast<INonDelegatingUnknown*>(this)))
        , m_isMic(isMic)
        , m_bIsInitialized(false)
        , m_bIsLocked(false)
        , m_loggedFirstProcess(false)
        , m_dsp(nullptr)
        , m_micDsp(nullptr)
        , m_sampleRate(48000.0f)
        , m_channels(2)
        , m_lastVersion(0)
        , m_lastSbTriggerId(0)
        , m_sbInitialized(false)
        , m_cfgSeq(0)
        , m_rtAppliedCfgSeq(0)
        , m_micCfgSeq(0)
        , m_rtAppliedMicSeq(0)
        , m_sbState(0)
        , m_sbPendingFrames(0)
        , m_sbPendingRate(48000)
        , m_sbPendingCh(1)
        , m_sbPendingGain(1.0f)
        , m_sbPendingStop(false)
        , m_workerThread(nullptr)
        , m_stopEvent(nullptr)
        , m_lastAudioTickMs(0)
        , m_lastHeartbeatTickMs(0)
        , m_framesProcessed(0)
    {
        std::memset(&m_sharedCfg, 0, sizeof(m_sharedCfg));
        std::memset(&m_sharedMicCfg, 0, sizeof(m_sharedMicCfg));
        g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
    }

    ~EQPlusAPO() {
        stopIpcWorker();
        if (m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = nullptr;
        }
        if (m_micDsp) {
            eqplus_mic_dsp_destroy(m_micDsp);
            m_micDsp = nullptr;
        }
        g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
    }

    // Неделегирующий IUnknown (используется напрямую внешним агрегатором)
    STDMETHODIMP NonDelegatingQueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;

        if (riid == IID_IUnknown) {
            *ppv = static_cast<INonDelegatingUnknown*>(this);
            NonDelegatingAddRef();
            return S_OK;
        }

        if (riid == __uuidof(IAudioProcessingObject)) {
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

        // Стандартное правило COM-агрегации: AddRef вызывается у управляющего внешнего IUnknown.
        reinterpret_cast<IUnknown*>(*ppv)->AddRef();
        return S_OK;
    }

    STDMETHODIMP_(ULONG) NonDelegatingAddRef() override {
        return static_cast<ULONG>(m_refCount.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    STDMETHODIMP_(ULONG) NonDelegatingRelease() override {
        ULONG remaining = static_cast<ULONG>(m_refCount.fetch_sub(1, std::memory_order_acq_rel) - 1);
        if (remaining == 0) {
            delete this;
        }
        return remaining;
    }

    // Делегирующий IUnknown (перенаправляет внешнему агрегатору или себе, если объект создан отдельно)
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        return m_pUnkOuter->QueryInterface(riid, ppv);
    }

    STDMETHODIMP_(ULONG) AddRef() override {
        return m_pUnkOuter->AddRef();
    }

    STDMETHODIMP_(ULONG) Release() override {
        return m_pUnkOuter->Release();
    }

    // IAudioProcessingObject
    STDMETHODIMP Reset() override {
        if (m_bIsLocked) {
            if (m_isMic && m_micDsp) {
                eqplus_mic_dsp_destroy(m_micDsp);
                m_micDsp = eqplus_mic_dsp_create(m_sampleRate, m_channels);
                m_rtAppliedMicSeq = 0;
            } else if (!m_isMic && m_dsp) {
                eqplus_dsp_destroy(m_dsp);
                m_dsp = eqplus_dsp_create(m_sampleRate, m_channels);
                m_rtAppliedCfgSeq = 0;
            }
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
        std::memcpy(props, m_isMic ? &g_micRegProps : &g_regProps, sizeof(APO_REG_PROPERTIES));
        props->u32NumAPOInterfaces = 5;
        for (size_t i = 0; i < 5; ++i) {
            props->iidAPOInterfaceList[i] = g_apoInterfaces[i];
        }
        *ppRegProps = props;
        return S_OK;
    }

    STDMETHODIMP Initialize(UINT32 cbDataSize, BYTE* pbyData) override {
        char buf[96];
        std::snprintf(buf, sizeof(buf), "Initialize OK (cbDataSize=%u)", cbDataSize);
        appendTrace(buf);
        if (cbDataSize >= sizeof(APOInitBaseStruct) && pbyData != nullptr) {
            auto* initBase = reinterpret_cast<APOInitBaseStruct*>(pbyData);
            const CLSID expectedClsid = m_isMic ? CLSID_EQPlusMicAPO : CLSID_EQPlusAPO;
            if (initBase->clsid != expectedClsid) {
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
        return validateFormat("IsInputFormatSupported", pOutputFormat, pRequestedInputFormat, ppSupportedInputFormat);
    }

    STDMETHODIMP IsOutputFormatSupported(
        IAudioMediaType* pInputFormat,
        IAudioMediaType* pRequestedOutputFormat,
        IAudioMediaType** ppSupportedOutputFormat) override
    {
        return validateFormat("IsOutputFormatSupported", pInputFormat, pRequestedOutputFormat, ppSupportedOutputFormat);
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
            appendTrace("LockForProcess: E_INVALIDARG");
            return E_INVALIDARG;
        }

        UNCOMPRESSEDAUDIOFORMAT inFmt{};
        if (!ppInputConnections[0]->pFormat ||
            FAILED(ppInputConnections[0]->pFormat->GetUncompressedAudioFormat(&inFmt)))
        {
            appendTrace("LockForProcess: format query failed");
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        m_sampleRate = inFmt.fFramesPerSecond;
        m_channels   = inFmt.dwSamplesPerFrame;
        if (m_sampleRate < 8000.0f) m_sampleRate = 48000.0f;
        if (m_channels == 0 || m_channels > 8) m_channels = 2;

        stopIpcWorker();
        if (m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = nullptr;
        }
        if (m_micDsp) {
            eqplus_mic_dsp_destroy(m_micDsp);
            m_micDsp = nullptr;
        }
        if (m_isMic) {
            m_micDsp = eqplus_mic_dsp_create(m_sampleRate, m_channels);
        } else {
            m_dsp = eqplus_dsp_create(m_sampleRate, m_channels);
        }
        m_lastVersion = 0;
        m_rtAppliedCfgSeq = 0;
        m_rtAppliedMicSeq = 0;
        m_sbState.store(0, std::memory_order_relaxed);
        m_loggedFirstProcess = false;
        m_lastAudioTickMs.store(GetTickCount64(), std::memory_order_relaxed);
        m_bIsLocked = true;

        // Читаем начальную конфигурацию синхронно до старта RT-потока и запускаем фоновый IPC-поток
        pollLiveConfig(true);
        applyPendingConfigOnRtThread();
        writeHeartbeat(GetTickCount64());
        startIpcWorker();

        char buf[128];
        std::snprintf(buf, sizeof(buf), "LockForProcess OK (sr=%.0f, ch=%u)", m_sampleRate, m_channels);
        appendTrace(buf);
        return S_OK;
    }

    STDMETHODIMP UnlockForProcess() override {
        m_bIsLocked = false;
        stopIpcWorker();
        if (m_dsp) {
            eqplus_dsp_destroy(m_dsp);
            m_dsp = nullptr;
        }
        if (m_micDsp) {
            eqplus_mic_dsp_destroy(m_micDsp);
            m_micDsp = nullptr;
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

        // Строго lock-free и без дискового I/O на аудио-потоке реального времени!
        applyPendingConfigOnRtThread();
        const uint64_t nowMs = GetTickCount64();
        m_lastAudioTickMs.store(nowMs, std::memory_order_relaxed);

        const bool sbPlaying = m_isMic && m_micDsp && (eqplus_mic_sb_is_playing(m_micDsp) != 0);
        if ((inConn->u32BufferFlags == BUFFER_SILENT && !sbPlaying) || frames == 0) {
            outConn->u32BufferFlags = BUFFER_SILENT;
            if (outConn->pBuffer && frames > 0) {
                std::memset(
                    reinterpret_cast<void*>(outConn->pBuffer),
                    0,
                    static_cast<size_t>(frames) * m_channels * sizeof(float)
                );
            }
            return;
        }

        if (!m_loggedFirstProcess) {
            m_loggedFirstProcess = true;
            appendTrace("APOProcess: LIVE AUDIO ACTIVE!");
        }

        outConn->u32BufferFlags = BUFFER_VALID;
        float* inBuf  = reinterpret_cast<float*>(inConn->pBuffer);
        float* outBuf = reinterpret_cast<float*>(outConn->pBuffer);
        if (!outBuf) return;

        if (inConn->u32BufferFlags == BUFFER_SILENT || !inBuf) {
            std::memset(outBuf, 0, static_cast<size_t>(frames) * m_channels * sizeof(float));
        } else if (inBuf != outBuf) {
            std::memcpy(outBuf, inBuf, static_cast<size_t>(frames) * m_channels * sizeof(float));
        }

        if (m_isMic) {
            if (m_micDsp) {
                eqplus_mic_dsp_process(m_micDsp, outBuf, frames, m_channels);
            }
        } else if (m_dsp) {
            eqplus_dsp_process(m_dsp, outBuf, frames, m_channels);
        }

        m_framesProcessed.fetch_add(frames, std::memory_order_relaxed);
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
        const char* tag,
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedFormat,
        IAudioMediaType** ppSupportedFormat)
    {
        if (!pRequestedFormat) return E_POINTER;
        UNCOMPRESSEDAUDIOFORMAT reqFmt{};
        if (FAILED(pRequestedFormat->GetUncompressedAudioFormat(&reqFmt))) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        DWORD targetCh = reqFmt.dwSamplesPerFrame;
        FLOAT targetSr = reqFmt.fFramesPerSecond;
        DWORD targetMask = reqFmt.dwChannelMask;

        if (pOppositeFormat) {
            UNCOMPRESSEDAUDIOFORMAT oppFmt{};
            if (SUCCEEDED(pOppositeFormat->GetUncompressedAudioFormat(&oppFmt))) {
                targetCh = oppFmt.dwSamplesPerFrame;
                targetSr = oppFmt.fFramesPerSecond;
                targetMask = oppFmt.dwChannelMask;
            }
        }

        if (targetCh == 0 || targetCh > 8 || targetSr < 8000.0f) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }

        const bool exactMatch =
            reqFmt.guidFormatType == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT &&
            reqFmt.dwBytesPerSampleContainer == 4 &&
            reqFmt.dwValidBitsPerSample == 32 &&
            reqFmt.dwSamplesPerFrame == targetCh &&
            reqFmt.fFramesPerSecond == targetSr;

        if (exactMatch) {
            if (ppSupportedFormat) {
                *ppSupportedFormat = pRequestedFormat;
                pRequestedFormat->AddRef();
            }
            return S_OK;
        }

        char buf[160];
        std::snprintf(buf, sizeof(buf), "%s -> S_FALSE float32 (ch=%lu sr=%.0f)", tag, targetCh, targetSr);
        appendTrace(buf);

        if (ppSupportedFormat) {
            *ppSupportedFormat = new (std::nothrow) FloatAudioMediaType(targetCh, targetSr, targetMask);
            if (!*ppSupportedFormat) return E_OUTOFMEMORY;
        }
        return S_FALSE;
    }

    static DWORD WINAPI ipcWorkerProc(LPVOID param) {
        auto* self = static_cast<EQPlusAPO*>(param);
        self->ipcWorkerLoop();
        return 0;
    }

    void startIpcWorker() {
        if (m_workerThread) return;
        m_stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        if (!m_stopEvent) return;
        m_lastHeartbeatTickMs = GetTickCount64();
        m_workerThread = CreateThread(nullptr, 0, &EQPlusAPO::ipcWorkerProc, this, 0, nullptr);
        if (m_workerThread) {
            SetThreadPriority(m_workerThread, THREAD_PRIORITY_BELOW_NORMAL);
        } else {
            CloseHandle(m_stopEvent);
            m_stopEvent = nullptr;
        }
    }

    void stopIpcWorker() {
        if (m_stopEvent) {
            SetEvent(m_stopEvent);
        }
        if (m_workerThread) {
            WaitForSingleObject(m_workerThread, 3000);
            CloseHandle(m_workerThread);
            m_workerThread = nullptr;
        }
        if (m_stopEvent) {
            CloseHandle(m_stopEvent);
            m_stopEvent = nullptr;
        }
    }

    void ipcWorkerLoop() {
        while (m_stopEvent && WaitForSingleObject(m_stopEvent, 30) == WAIT_TIMEOUT) {
            pollLiveConfig(false);
            const uint64_t nowMs = GetTickCount64();
            if (nowMs - m_lastHeartbeatTickMs >= 1000) {
                m_lastHeartbeatTickMs = nowMs;
                const uint64_t lastAudio = m_lastAudioTickMs.load(std::memory_order_relaxed);
                if (nowMs - lastAudio <= 2500) {
                    writeHeartbeat(nowMs);
                }
            }
        }
    }

    void applyPendingConfigOnRtThread() {
        if (m_isMic) {
            if (m_micDsp) {
                const uint32_t s1 = m_micCfgSeq.load(std::memory_order_acquire);
                if ((s1 & 1u) == 0u && s1 != m_rtAppliedMicSeq) {
                    const LiveMicDspConfig localCfg = m_sharedMicCfg;
                    std::atomic_thread_fence(std::memory_order_acquire);
                    if (s1 == m_micCfgSeq.load(std::memory_order_relaxed) && localCfg.magic == LIVE_MIC_MAGIC) {
                        eqplus_mic_dsp_update(m_micDsp, &localCfg);
                        m_rtAppliedMicSeq = s1;
                    }
                }
                if (m_sbState.load(std::memory_order_acquire) == 1u) {
                    if (m_sbPendingStop || m_sbPendingFrames == 0) {
                        eqplus_mic_sb_stop(m_micDsp);
                    } else if (!m_sbScratch.empty()) {
                        eqplus_mic_sb_play(
                            m_micDsp,
                            m_sbScratch.data(),
                            m_sbPendingFrames,
                            m_sbPendingRate,
                            m_sbPendingCh,
                            m_sbPendingGain
                        );
                    }
                    m_sbState.store(0, std::memory_order_release);
                }
            }
            return;
        }

        if (!m_dsp) return;
        const uint32_t s1 = m_cfgSeq.load(std::memory_order_acquire);
        if ((s1 & 1u) == 0u && s1 != m_rtAppliedCfgSeq) {
            const LiveDspConfig localCfg = m_sharedCfg;
            std::atomic_thread_fence(std::memory_order_acquire);
            if (s1 == m_cfgSeq.load(std::memory_order_relaxed) && localCfg.magic == LIVE_DSP_MAGIC) {
                eqplus_dsp_update(m_dsp, &localCfg);
                m_rtAppliedCfgSeq = s1;
            }
        }
    }

    void pollLiveConfig(bool force) {
        if (m_isMic) {
            if (!m_micDsp) return;
            HANDLE hFile = CreateFileW(
                LIVE_MIC_CONFIG_PATH,
                GENERIC_READ,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                nullptr,
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                nullptr
            );
            if (hFile != INVALID_HANDLE_VALUE) {
                LiveMicDspConfig cfg{};
                DWORD bytesRead = 0;
                BOOL ok = ReadFile(hFile, &cfg, sizeof(cfg), &bytesRead, nullptr);
                CloseHandle(hFile);

                if (ok && bytesRead == sizeof(cfg) && cfg.magic == LIVE_MIC_MAGIC) {
                    if (force || cfg.version != m_lastVersion || std::memcmp(&cfg, &m_sharedMicCfg, sizeof(cfg)) != 0) {
                        m_lastVersion = cfg.version;
                        const uint32_t s = m_micCfgSeq.load(std::memory_order_relaxed);
                        m_micCfgSeq.store(s + 1, std::memory_order_release);
                        m_sharedMicCfg = cfg;
                        m_micCfgSeq.store(s + 2, std::memory_order_release);
                    }
                }
            }
            pollSoundboardClip(force);
            return;
        }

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
            if (force || cfg.version != m_lastVersion || std::memcmp(&cfg, &m_sharedCfg, sizeof(cfg)) != 0) {
                m_lastVersion = cfg.version;
                const uint32_t s = m_cfgSeq.load(std::memory_order_relaxed);
                m_cfgSeq.store(s + 1, std::memory_order_release);
                m_sharedCfg = cfg;
                m_cfgSeq.store(s + 2, std::memory_order_release);
            }
        }
    }

    void pollSoundboardClip(bool ignoreExisting) {
        if (!m_isMic || !m_micDsp) return;
        // Пока RT-поток не забрал предыдущий триггер саундборда, буфер трогать нельзя.
        if (!ignoreExisting && m_sbState.load(std::memory_order_acquire) != 0u) return;

        HANDLE hFile = CreateFileW(
            SOUNDBOARD_CLIP_PATH,
            GENERIC_READ,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            nullptr,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            nullptr
        );
        if (hFile == INVALID_HANDLE_VALUE) {
            if (ignoreExisting) m_sbInitialized = true;
            return;
        }

        SoundboardClipHeader hdr{};
        DWORD bytesRead = 0;
        BOOL ok = ReadFile(hFile, &hdr, sizeof(hdr), &bytesRead, nullptr);
        if (!ok || bytesRead != sizeof(hdr) || hdr.magic != SOUNDBOARD_MAGIC) {
            CloseHandle(hFile);
            return;
        }

        if (!m_sbInitialized || ignoreExisting) {
            m_lastSbTriggerId = hdr.trigger_id;
            m_sbInitialized = true;
            CloseHandle(hFile);
            return;
        }

        if (hdr.trigger_id == m_lastSbTriggerId) {
            CloseHandle(hFile);
            return;
        }
        m_lastSbTriggerId = hdr.trigger_id;

        if (hdr.stop_flag != 0 || hdr.frame_count == 0) {
            CloseHandle(hFile);
            m_sbPendingStop = true;
            m_sbPendingFrames = 0;
            m_sbState.store(1, std::memory_order_release);
            return;
        }

        const uint32_t ch = (hdr.channels == 2) ? 2u : 1u;
        const uint32_t maxFrames = 48000u * 60u;
        const uint32_t frames = (hdr.frame_count > maxFrames) ? maxFrames : hdr.frame_count;
        const size_t totalSamples = static_cast<size_t>(frames) * ch;
        const DWORD expectedBytes = static_cast<DWORD>(totalSamples * sizeof(float));

        m_sbScratch.resize(totalSamples);
        DWORD payloadRead = 0;
        BOOL readOk = ReadFile(hFile, m_sbScratch.data(), expectedBytes, &payloadRead, nullptr);
        CloseHandle(hFile);

        if (readOk && payloadRead >= ch * sizeof(float)) {
            const uint32_t gotFrames = static_cast<uint32_t>(payloadRead / (ch * sizeof(float)));
            m_sbPendingStop = false;
            m_sbPendingFrames = gotFrames;
            m_sbPendingRate = hdr.sample_rate;
            m_sbPendingCh = ch;
            m_sbPendingGain = hdr.gain;
            m_sbState.store(1, std::memory_order_release);
        }
    }

    void writeHeartbeat(uint64_t nowMs) {
        HANDLE hFile = CreateFileW(
            m_isMic ? MIC_HEARTBEAT_PATH : HEARTBEAT_PATH,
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
        hb._pad = 0;
        hb.frames_processed = m_framesProcessed.load(std::memory_order_relaxed);
        hb.last_tick_ms = nowMs;

        DWORD written = 0;
        WriteFile(hFile, &hb, sizeof(hb), &written, nullptr);
        CloseHandle(hFile);
    }

    std::atomic<long>     m_refCount;
    IUnknown*             m_pUnkOuter;
    bool                  m_isMic;
    bool                  m_bIsInitialized;
    bool                  m_bIsLocked;
    bool                  m_loggedFirstProcess;
    EqPlusApoHandle*      m_dsp;
    EqPlusMicApoHandle*   m_micDsp;
    float                 m_sampleRate;
    uint32_t              m_channels;
    uint32_t              m_lastVersion;
    uint32_t              m_lastSbTriggerId;
    bool                  m_sbInitialized;
    std::vector<float>    m_sbScratch;
    std::atomic<uint32_t> m_cfgSeq;
    LiveDspConfig         m_sharedCfg;
    uint32_t              m_rtAppliedCfgSeq;
    std::atomic<uint32_t> m_micCfgSeq;
    LiveMicDspConfig      m_sharedMicCfg;
    uint32_t              m_rtAppliedMicSeq;
    std::atomic<uint32_t> m_sbState;
    uint32_t              m_sbPendingFrames;
    uint32_t              m_sbPendingRate;
    uint32_t              m_sbPendingCh;
    float                 m_sbPendingGain;
    bool                  m_sbPendingStop;
    HANDLE                m_workerThread;
    HANDLE                m_stopEvent;
    std::atomic<uint64_t> m_lastAudioTickMs;
    uint64_t              m_lastHeartbeatTickMs;
    std::atomic<uint64_t> m_framesProcessed;
};

class EQPlusClassFactory final : public IClassFactory {
public:
    explicit EQPlusClassFactory(bool isMic) : m_refCount(1), m_isMic(isMic) {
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
        // Стандартное правило COM-агрегации: агрегированные объекты должны сначала запрашивать IID_IUnknown.
        if (pUnkOuter != nullptr && riid != IID_IUnknown) {
            return CLASS_E_NOAGGREGATION;
        }

        EQPlusAPO* apo = new (std::nothrow) EQPlusAPO(pUnkOuter, m_isMic);
        if (!apo) return E_OUTOFMEMORY;

        HRESULT hr = apo->NonDelegatingQueryInterface(riid, ppv);
        apo->NonDelegatingRelease();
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
    bool              m_isMic;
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
    bool isMic = false;
    if (rclsid == CLSID_EQPlusAPO) {
        isMic = false;
    } else if (rclsid == CLSID_EQPlusMicAPO) {
        isMic = true;
    } else {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    EQPlusClassFactory* factory = new (std::nothrow) EQPlusClassFactory(isMic);
    if (!factory) return E_OUTOFMEMORY;
    HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}
