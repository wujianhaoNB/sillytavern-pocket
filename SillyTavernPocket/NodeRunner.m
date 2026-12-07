#import "NodeRunner.h"
#import <NodeMobile/NodeMobile.h>

#include <unistd.h>
#include <pthread.h>

// 由 NodeMobile 提供的入口
extern int node_start(int argc, char *argv[]);

static NSMutableArray<NSValue *> *gArgs = nil;

@implementation NodeRunner

+ (BOOL)startEngineWithProjectPath:(NSString *)projectPath
                        entryPoint:(NSString *)entryPoint {
    // 路径要一直有效到进程结束，所以留强引用
    NSString *project = [projectPath copy];
    NSString *entry = [entryPoint copy];

    static dispatch_once_t once;
    static BOOL started = NO;
    dispatch_once(&once, ^{
        [self redirectStdio];

        // argv 必须长期有效，用 static 缓冲区
        static char node[] = "node";
        static char *home = NULL;
        static char *script = NULL;
        static char *argv[3];

        home = strdup(project.UTF8String);
        script = strdup(entry.UTF8String);
        argv[0] = node;
        argv[1] = script;
        argv[2] = NULL;

        gArgs = [NSMutableArray array];
        [gArgs addObject:[NSValue valueWithPointer:home]];
        [gArgs addObject:[NSValue valueWithPointer:script]];

        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            int rc = node_start(2, argv);
            [self emit:[NSString stringWithFormat:@"[node] exited rc=%d", rc]];
        });

        started = YES;
    });

    return started;
}

+ (void)stopEngine {
    // nodejs-mobile 没有优雅退出 API；进程退出即停止
    [self emit:@"[node] stop requested"];
}

/// 把 stdout / stderr 重定向到管道，逐行发通知给 Swift 显示
+ (void)redirectStdio {
    int fds[2];
    if (pipe(fds) != 0) { return; }

    dup2(fds[1], STDOUT_FILENO);
    dup2(fds[1], STDERR_FILENO);
    close(fds[1]);
    setvbuf(stdout, NULL, _IONBF, 0);

    int readFd = fds[0];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        char buffer[4096];
        NSMutableString *partial = [NSMutableString string];
        while (YES) {
            ssize_t n = read(readFd, buffer, sizeof(buffer) - 1);
            if (n <= 0) { break; }
            buffer[n] = '\0';
            NSString *chunk = [NSString stringWithUTF8String:buffer] ?: @"";
            [partial appendString:chunk];

            NSArray<NSString *> *lines = [partial componentsSeparatedByString:@"\n"];
            for (NSUInteger i = 0; i + 1 < lines.count; i++) {
                [self emit:lines[i]];
            }
            NSString *tail = lines.lastObject ?: @"";
            [partial setString:tail];
        }
    });
}

+ (void)emit:(NSString *)line {
    NSLog(@"[node] %@", line);
    dispatch_async(dispatch_get_main_queue(), ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:@"pocket.node.log"
                                                            object:line ?: @""];
    });
}

@end
