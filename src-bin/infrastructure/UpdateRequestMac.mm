// The update check's request on macOS: an NSURLSession of its own, ephemeral, with no cookie
// storage, no cache and no credential storage. The system's proxy settings and certificates apply.
//
// Manual reference counting, like the rest of the app's Objective-C++.
#ifdef __APPLE__

#include "UpdateRequest.h"

#import <Foundation/Foundation.h>

#include <dispatch/dispatch.h>

using UpdateRequest::Answer;

// Its methods run on the session's own queue, one at a time
@interface BinEyeUpdateFetch : NSObject <NSURLSessionDataDelegate> {
@public
    Answer answer;
    /// The task is over: `answer` is whole
    dispatch_semaphore_t done;
    /// The session is over: no method runs any more
    dispatch_semaphore_t closed;
}
@end

@implementation BinEyeUpdateFetch

- (instancetype)init {
    if ((self = [super init])) {
        done = dispatch_semaphore_create(0);
        closed = dispatch_semaphore_create(0);
    }
    return self;
}

- (void)dealloc {
    dispatch_release(done);
    dispatch_release(closed);
    [super dealloc];
}

- (void)URLSession:(NSURLSession*)session
                          task:(NSURLSessionTask*)task
    willPerformHTTPRedirection:(NSHTTPURLResponse*)response
                    newRequest:(NSURLRequest*)request
             completionHandler:(void (^)(NSURLRequest*))completionHandler {
    // The redirect itself is the answer
    completionHandler(nil);
}

- (void)URLSession:(NSURLSession*)session
              dataTask:(NSURLSessionDataTask*)task
    didReceiveResponse:(NSURLResponse*)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
    if ([response isKindOfClass:[NSHTTPURLResponse class]]) {
        answer.status = static_cast<int>(static_cast<NSHTTPURLResponse*>(response).statusCode);
        answer.sent = true;
    }
    if (answer.status == 200) {
        completionHandler(NSURLSessionResponseAllow);
        return;
    }
    if (answer.status) answer.end = Answer::End::Answered;
    completionHandler(NSURLSessionResponseCancel);
}

- (void)URLSession:(NSURLSession*)session
          dataTask:(NSURLSessionDataTask*)task
    didReceiveData:(NSData*)data {
    if (answer.end == Answer::End::TooLong) return;
    if (answer.body.size() + data.length > UpdateRequest::MAX_BODY) {
        answer.end = Answer::End::TooLong;
        answer.body.clear();
        [task cancel];
        return;
    }
    answer.body.append(static_cast<const char*>(data.bytes), data.length);
}

- (void)URLSession:(NSURLSession*)session
                          task:(NSURLSessionTask*)task
    didFinishCollectingMetrics:(NSURLSessionTaskMetrics*)metrics {
    for (NSURLSessionTaskTransactionMetrics* transaction in metrics.transactionMetrics) {
        if (transaction.requestStartDate) answer.sent = true;
    }
}

- (void)URLSession:(NSURLSession*)session
                    task:(NSURLSessionTask*)task
    didCompleteWithError:(NSError*)error {
    if (answer.end == Answer::End::Failed) {
        if (!error && answer.status) {
            answer.end = Answer::End::Answered;
        } else if ([error.domain isEqualToString:NSURLErrorDomain] &&
                   error.code == NSURLErrorTimedOut) {
            answer.end = Answer::End::TimedOut;
        }
    }
    dispatch_semaphore_signal(done);
}

- (void)URLSession:(NSURLSession*)session didBecomeInvalidWithError:(NSError*)error {
    dispatch_semaphore_signal(closed);
}

@end

namespace UpdateRequest {

Answer fetch(const Address& address, const std::string& userAgent, Cancellation& cancellation) {
    @autoreleasepool {
        NSURL* url = [NSURL URLWithString:[NSString stringWithUTF8String:address.url().c_str()]];
        if (!url) return Answer();
        NSMutableURLRequest* request = [NSMutableURLRequest requestWithURL:url];
        [request setValue:[NSString stringWithUTF8String:userAgent.c_str()]
            forHTTPHeaderField:@"User-Agent"];
        [request setValue:@"application/json" forHTTPHeaderField:@"Accept"];
        // Left out, the system adds the user's languages and its own encodings. An empty
        // Accept-Language is the least it sends
        [request setValue:@"" forHTTPHeaderField:@"Accept-Language"];
        [request setValue:@"identity" forHTTPHeaderField:@"Accept-Encoding"];

        NSURLSessionConfiguration* configuration =
            [NSURLSessionConfiguration ephemeralSessionConfiguration];
        configuration.HTTPCookieStorage = nil;
        configuration.HTTPShouldSetCookies = NO;
        configuration.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
        configuration.URLCredentialStorage = nil;
        configuration.URLCache = nil;
        configuration.timeoutIntervalForRequest = TIME_LIMIT.count();
        configuration.timeoutIntervalForResource = TIME_LIMIT.count();

        BinEyeUpdateFetch* fetch = [[BinEyeUpdateFetch alloc] init];
        // The session keeps its delegate until it's invalidated
        NSURLSession* session = [NSURLSession sessionWithConfiguration:configuration
                                                              delegate:fetch
                                                         delegateQueue:nil];
        NSURLSessionDataTask* task = [session dataTaskWithRequest:request];
        dispatch_semaphore_t done = fetch->done;
        cancellation.onCancel([done] { dispatch_semaphore_signal(done); });
        [task resume];
        const intptr_t late = dispatch_semaphore_wait(
            done, dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(TIME_LIMIT.count()) *
                                                       static_cast<int64_t>(NSEC_PER_SEC)));
        cancellation.onCancel(nullptr);

        [session invalidateAndCancel];
        dispatch_semaphore_wait(fetch->closed, DISPATCH_TIME_FOREVER);
        Answer answer = fetch->answer;
        [fetch release];
        if (cancellation.cancelled()) {
            answer.end = Answer::End::Cancelled;
        } else if (late) {
            answer.end = Answer::End::TimedOut;
        }
        return answer;
    }
}

} // namespace UpdateRequest

#endif
