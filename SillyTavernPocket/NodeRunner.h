#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface NodeRunner : NSObject

/// 起 Node 运行时。projectPath 是 nodejs-project 目录，entryPoint 是 main.js 绝对路径。
/// 返回 YES 表示 node_start 调用成功（不代表脚本本身没报错）。
+ (BOOL)startEngineWithProjectPath:(NSString *)projectPath
                        entryPoint:(NSString *)entryPoint;

/// 停引擎（目前是直接 exit；iOS 上一般不主动调）
+ (void)stopEngine;

@end

NS_ASSUME_NONNULL_END
