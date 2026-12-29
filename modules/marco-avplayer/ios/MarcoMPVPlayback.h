#import <Foundation/Foundation.h>
#import <QuartzCore/QuartzCore.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^MarcoMPVEventHandler)(NSString *name, NSDictionary<NSString *, id> *payload);

@interface MarcoMPVPlayback : NSObject
+ (BOOL)isSupported NS_SWIFT_NAME(isSupported());
@property (nonatomic, readonly) CALayer *videoLayer;
- (instancetype)initWithHandler:(MarcoMPVEventHandler)handler NS_SWIFT_NAME(init(handler:));
- (void)loadURL:(NSString *)url headers:(NSDictionary<NSString *, NSString *> *)headers NS_SWIFT_NAME(load(url:headers:));
- (void)setPaused:(BOOL)paused NS_SWIFT_NAME(pause(_:));
- (void)seekSeconds:(double)time NS_SWIFT_NAME(seek(_:));
- (void)changeRate:(double)rate NS_SWIFT_NAME(rate(_:));
- (void)changeVolume:(double)volume NS_SWIFT_NAME(volume(_:));
- (void)selectType:(NSString *)type track:(NSInteger)identifier NS_SWIFT_NAME(select(type:id:));
- (void)invalidate;
@end

NS_ASSUME_NONNULL_END
