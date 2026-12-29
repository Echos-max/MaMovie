#import <UIKit/UIKit.h>
#include "MarcoJVMBridge.h"

static BOOL check_invocation(NSString *home, NSString *archive) {
    NSArray<NSString *> *fields = @[[home stringByAppendingPathComponent:archive],
        @"com.github.catvod.spider.CatalogFixture", @"测试", @"search", @"星际", @"2", @"false", @"0", @"0"];
    NSMutableArray<NSString *> *encoded = [NSMutableArray arrayWithCapacity:fields.count];
    for (NSString *field in fields) {
        [encoded addObject:[[field dataUsingEncoding:NSUTF8StringEncoding] base64EncodedStringWithOptions:0]];
    }
    char *raw = marco_jvm_invoke([encoded componentsJoinedByString:@"\n"].UTF8String);
    if (!raw) return NO;
    NSString *response = [NSString stringWithUTF8String:raw];
    marco_jvm_free_response(raw);
    if (![response hasPrefix:@"ok:"]) return NO;
    NSData *payload = [[NSData alloc] initWithBase64EncodedString:[response substringFromIndex:3] options:0];
    return [payload isEqualToData:[@"测试:search:星际:false:2" dataUsingEncoding:NSUTF8StringEncoding]];
}

static void run_probe(void) {
    NSFileManager *files = NSFileManager.defaultManager;
    NSURL *logs = [files URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *trace = [logs URLByAppendingPathComponent:@"marco-jvm-startup.txt"];
    NSURL *fatal = [logs URLByAppendingPathComponent:@"marco-jvm-fatal.txt"];
    NSURL *result = [logs URLByAppendingPathComponent:@"marco-jvm-result.txt"];
    [files createDirectoryAtURL:logs withIntermediateDirectories:YES attributes:nil error:nil];
    [@"starting\n" writeToURL:trace atomically:YES encoding:NSUTF8StringEncoding error:nil];

    NSString *home = [NSBundle.mainBundle.bundlePath stringByAppendingPathComponent:@"lib"];
    NSString *libraries = [home stringByAppendingPathComponent:@"dex-libs"];
    NSArray<NSString *> *names = [[files contentsOfDirectoryAtPath:libraries error:nil] sortedArrayUsingSelector:@selector(compare:)];
    NSMutableArray<NSString *> *classpath = [NSMutableArray array];
    if (home) [classpath addObject:[home stringByAppendingPathComponent:@"startup-fixture.jar"]];
    for (NSString *name in names) {
        if ([name.pathExtension isEqualToString:@"jar"]) [classpath addObject:[libraries stringByAppendingPathComponent:name]];
    }

    int status = [files fileExistsAtPath:[home stringByAppendingPathComponent:@"lib/modules"]] && classpath.count > 1
        ? marco_jvm_run_startup_probe(home.fileSystemRepresentation, [classpath componentsJoinedByString:@":"].UTF8String,
                                     trace.fileSystemRepresentation, fatal.fileSystemRepresentation,
                                     NSTemporaryDirectory().fileSystemRepresentation)
        : -120;
    if (status == 42) {
        NSArray<NSString *> *archives = @[@"catalog-fixture.jar", @"catalog-fixture.dex", @"catalog-multidex-fixture.jar"];
        for (NSString *archive in archives) {
            if (!check_invocation(home, archive)) {
                NSLog(@"JNI request failed for %@", archive);
                status = -123;
                break;
            }
        }
    }
    [[NSString stringWithFormat:@"%d\n", status] writeToURL:result atomically:YES encoding:NSUTF8StringEncoding error:nil];
}

@interface ProbeScene : UIResponder <UIWindowSceneDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation ProbeScene
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    (void)session;
    (void)options;
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    self.window.rootViewController = [UIViewController new];
    [self.window makeKeyAndVisible];
    static dispatch_once_t started;
    dispatch_once(&started, ^{
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{ run_probe(); });
    });
}
@end

@interface ProbeApp : UIResponder <UIApplicationDelegate>
@end
@implementation ProbeApp
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass(ProbeApp.class));
    }
}
