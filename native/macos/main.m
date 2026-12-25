#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

// 文件选择和结果提示留在主线程，原生分析独立运行。
@interface Launcher : NSObject <NSApplicationDelegate>
@property(nonatomic, strong) NSURL *dropped;
@property(nonatomic, strong) NSWindow *window;
@end

@implementation Launcher
- (void)application:(NSApplication *)app openURLs:(NSArray<NSURL *> *)urls {
    if (urls.count == 1 && urls.firstObject.isFileURL) self.dropped = urls.firstObject;
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [NSApp activateIgnoringOtherApps:YES];
    NSURL *input = self.dropped;
    if (!input) {
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.allowedContentTypes = @[[UTType typeWithFilenameExtension:@"nsjob"]];
        panel.message = @"选择音芽网页导出的 .nsjob 文件。";
        panel.prompt = @"开始处理";
        if ([panel runModal] != NSModalResponseOK) {
            [NSApp terminate:nil];
            return;
        }
        input = panel.URL;
    }
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 340, 72)
                                             styleMask:NSWindowStyleMaskTitled
                                               backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"音芽 · 正在本机处理";
    NSProgressIndicator *progress = [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(24, 24, 292, 24)];
    progress.indeterminate = YES;
    [self.window.contentView addSubview:progress];
    [progress startAnimation:nil];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSTask *job = [NSTask new];
        job.executableURL = [NSBundle.mainBundle.bundleURL URLByAppendingPathComponent:@"Contents/Helpers/notesprout"];
        job.arguments = @[input.path];
        NSPipe *pipe = [NSPipe pipe];
        job.standardOutput = pipe;
        job.standardError = pipe;
        NSError *error = nil;
        BOOL started = [job launchAndReturnError:&error];
        NSString *message = error.localizedDescription;
        if (started) {
            NSData *bytes = [pipe.fileHandleForReading readDataToEndOfFile];
            [job waitUntilExit];
            message = [[[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding]
                       stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet];
        }
        BOOL ok = started && job.terminationStatus == 0 && message.isAbsolutePath &&
                  [NSFileManager.defaultManager fileExistsAtPath:message];
        dispatch_async(dispatch_get_main_queue(), ^{
            [self.window orderOut:nil];
            NSAlert *alert = [NSAlert new];
            alert.messageText = ok ? @"处理完成" : @"未能生成结果";
            alert.informativeText = ok
                ? [@"请回到音芽网页，点击「导入结果」并选择下方文件。\n\n" stringByAppendingString:message]
                : (message.length ? message : @"请检查任务文件和保存目录后重试。");
            if (ok) [alert addButtonWithTitle:@"在访达中显示"];
            [alert addButtonWithTitle:@"关闭"];
            if ([alert runModal] == NSAlertFirstButtonReturn && ok) {
                [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:message]]];
            }
            [NSApp terminate:nil];
        });
    });
}
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        Launcher *launcher __attribute__((objc_precise_lifetime)) = [Launcher new];
        app.delegate = launcher;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
    return 0;
}
