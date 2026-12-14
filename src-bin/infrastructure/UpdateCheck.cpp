#include "UpdateCheck.h"

#include <cstdlib>
#include <memory>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

#include "../utils/BindingGuard.h"
#include "Console.h"
#include "UpdateRequest.h"

namespace UpdateCheck {

namespace {

using UpdateRequest::Cancellation;

std::mutex mutex;
// The thread of the request that runs, or of the last one
std::thread worker;
// Set while a request runs
std::shared_ptr<Cancellation> running;
// Who waits for it: a second call while one runs (the page loaded again) gets the same answer
std::vector<BindingGuard::Done> waiting;
bool ended = false;

void run(const std::string& userAgent, const std::shared_ptr<Cancellation>& cancellation) {
    const std::string result = UpdateRequest::resultJson(
        UpdateRequest::fetch(UpdateRequest::address(), userAgent, *cancellation));
    std::vector<BindingGuard::Done> waiters;
    {
        std::lock_guard<std::mutex> lock(mutex);
        running.reset();
        waiters.swap(waiting);
        if (ended) return;
    }
    fmtprint("[Update] {}\n", result);
    for (const auto& done : waiters) done(result);
}

void start(const std::string& userAgent, BindingGuard::Done done) {
    std::lock_guard<std::mutex> lock(mutex);
    if (ended) return;
    if (!running) {
        // The last request's thread has answered, or is about to: it takes no lock any more
        if (worker.joinable()) worker.join();
        auto cancellation = std::make_shared<Cancellation>();
        worker = std::thread(run, userAgent, cancellation);
        running = std::move(cancellation);
    }
    waiting.push_back(std::move(done));
}

} // namespace

void registerBindings(webview::webview& w, InstallKind::Kind kind, const std::string& version) {
    if (!InstallKind::checksForUpdates(kind)) return;
    // macOS ends the app inside exit(), where main never reaches its own shutdown()
    std::atexit(shutdown);
    BindingGuard::bindGuardedAsync(
        w, "checkForUpdate",
        [userAgent = "BinEye/" + version](const std::string&, BindingGuard::Done done) {
            start(userAgent, std::move(done));
        });
}

void shutdown() {
    std::thread last;
    {
        std::lock_guard<std::mutex> lock(mutex);
        ended = true;
        if (running) running->cancel();
        last.swap(worker);
    }
    if (last.joinable()) last.join();
}

} // namespace UpdateCheck
