#include <CFNetwork/CFNetwork.h>
#include <CoreFoundation/CoreFoundation.h>

#include "Proxy.h"

#include <memory>

namespace bineye::requests {

namespace {

struct Release {
    void operator()(CFTypeRef one) const { CFRelease(one); }
};
template <typename T>
using Held = std::unique_ptr<std::remove_pointer_t<T>, Release>;

std::string textOf(CFTypeRef value) {
    if (!value || CFGetTypeID(value) != CFStringGetTypeID()) return {};
    const auto text = static_cast<CFStringRef>(value);
    std::string out(static_cast<size_t>(CFStringGetMaximumSizeForEncoding(CFStringGetLength(text),
                                                                          kCFStringEncodingUTF8)) +
                        1,
                    '\0');
    if (!CFStringGetCString(text, out.data(), static_cast<CFIndex>(out.size()),
                            kCFStringEncodingUTF8))
        return {};
    out.resize(out.find('\0'));
    return out;
}

// The first that the system names and libcurl can use
std::string first(CFArrayRef proxies, CFURLRef url, bool mayRun);

void onScript(void* client, CFArrayRef proxies, CFErrorRef error) {
    if (proxies && !error)
        *static_cast<CFArrayRef*>(client) = static_cast<CFArrayRef>(CFRetain(proxies));
    CFRunLoopStop(CFRunLoopGetCurrent());
}

std::string byScript(CFURLRef script, CFURLRef url) {
    CFArrayRef found = nullptr;
    CFStreamClientContext context{0, &found, nullptr, nullptr, nullptr};
    const Held<CFRunLoopSourceRef> source(
        CFNetworkExecuteProxyAutoConfigurationURL(script, url, onScript, &context));
    if (!source) return {};
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source.get(), kCFRunLoopDefaultMode);
    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 30, false);
    CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source.get(), kCFRunLoopDefaultMode);
    CFRunLoopSourceInvalidate(source.get());
    if (!found) return {};
    const Held<CFArrayRef> proxies(found);
    return first(found, url, false);
}

std::string first(CFArrayRef proxies, CFURLRef url, bool mayRun) {
    for (CFIndex k = 0; k < CFArrayGetCount(proxies); ++k) {
        const auto one = static_cast<CFDictionaryRef>(CFArrayGetValueAtIndex(proxies, k));
        const auto type = static_cast<CFStringRef>(CFDictionaryGetValue(one, kCFProxyTypeKey));
        if (!type || CFEqual(type, kCFProxyTypeNone)) return {};
        if (CFEqual(type, kCFProxyTypeAutoConfigurationURL)) {
            const auto script =
                static_cast<CFURLRef>(CFDictionaryGetValue(one, kCFProxyAutoConfigurationURLKey));
            if (!mayRun || !script) continue;
            return byScript(script, url);
        }
        const bool isSocks = CFEqual(type, kCFProxyTypeSOCKS);
        if (!isSocks && !CFEqual(type, kCFProxyTypeHTTP) && !CFEqual(type, kCFProxyTypeHTTPS))
            continue;
        const std::string host = textOf(CFDictionaryGetValue(one, kCFProxyHostNameKey));
        const auto number =
            static_cast<CFNumberRef>(CFDictionaryGetValue(one, kCFProxyPortNumberKey));
        int port = 0;
        if (host.empty() || !number || !CFNumberGetValue(number, kCFNumberIntType, &port)) continue;
        const bool isV6 = host.find(':') != std::string::npos;
        // An "HTTPS proxy" is the one for https, spoken to without TLS
        return (isSocks ? "socks5h://" : "http://") + (isV6 ? "[" + host + "]" : host) + ":" +
               std::to_string(port);
    }
    return {};
}

} // namespace

std::string systemProxy(const Address& address) {
    const std::string text = address.target.scheme + "://" + address.authority + "/";
    const Held<CFURLRef> url(
        CFURLCreateWithBytes(nullptr, reinterpret_cast<const UInt8*>(text.data()),
                             static_cast<CFIndex>(text.size()), kCFStringEncodingUTF8, nullptr));
    const Held<CFDictionaryRef> settings(CFNetworkCopySystemProxySettings());
    if (!url || !settings) return {};
    const Held<CFArrayRef> proxies(CFNetworkCopyProxiesForURL(url.get(), settings.get()));
    return proxies ? first(proxies.get(), url.get(), true) : std::string();
}

} // namespace bineye::requests
