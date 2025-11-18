import * as vscode from 'vscode';
import { ConfigManager } from './config/ConfigManager';
import { ConfigCommands } from './config/ConfigCommands';
import { TextReplacer } from './processing/TextReplacer';
import { Logger } from './utils/Logger';

let configManager: ConfigManager;
let configCommands: ConfigCommands;
let textReplacer: TextReplacer;
let logger: Logger;

export function activate(context: vscode.ExtensionContext) {
    logger = new Logger();
    logger.info('Smart Text Replacer 插件正在激活...');

    // 初始化配置管理器
    configManager = new ConfigManager(context.extensionPath, context.globalStorageUri.fsPath, logger);
    
    // 初始化配置命令处理器
    configCommands = new ConfigCommands(configManager, logger);
    
    // 初始化文本替换器
    textReplacer = new TextReplacer(configManager, logger);

    // 注册命令：触发文本替换
    const triggerCommand = vscode.commands.registerCommand(
        'smartTextReplacer.triggerReplacement',
        async () => {
            await handleTextReplacement();
        }
    );

    // 注册命令：管理配置文件（主入口）
    const manageConfigsCommand = vscode.commands.registerCommand(
        'smartTextReplacer.manageConfigs',
        async () => {
            await configCommands.manageConfigs();
        }
    );

    // 监听文档切换事件，预加载配置
    const onDidChangeActiveEditor = vscode.window.onDidChangeActiveTextEditor(
        async (editor) => {
            if (editor) {
                const languageId = editor.document.languageId;
                await configManager.preloadLanguageConfig(languageId);
            }
        }
    );

    // 监听配置变更
    const onDidChangeConfiguration = vscode.workspace.onDidChangeConfiguration(
        (event) => {
            if (event.affectsConfiguration('smartTextReplacer')) {
                logger.info('检测到配置变更，重新加载...');
                configManager.reloadConfig();
            }
        }
    );

    context.subscriptions.push(
        triggerCommand,
        manageConfigsCommand,
        onDidChangeActiveEditor,
        onDidChangeConfiguration
    );

    // 初始化配置
    configManager.initialize().then(() => {
        logger.info('Smart Text Replacer 插件激活完成');
        
        // 如果有活动编辑器，预加载其语言配置
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor) {
            configManager.preloadLanguageConfig(activeEditor.document.languageId);
        }
    }).catch((error: any) => {
        logger.error('插件初始化失败:', error);
        vscode.window.showErrorMessage(`Smart Text Replacer 初始化失败: ${error.message}`);
    });
}

async function handleTextReplacement(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('没有活动的编辑器');
        return;
    }

    // 检查插件是否启用
    const config = vscode.workspace.getConfiguration('smartTextReplacer');
    if (!config.get<boolean>('enabled', true)) {
        vscode.window.showInformationMessage('Smart Text Replacer 已禁用');
        return;
    }

    try {
        const result = await textReplacer.processReplacement(editor);
        
        if (result.success) {
            logger.info(`文本替换成功: ${result.originalText} -> ${result.replacedText}`);
            
            if (config.get<boolean>('showNotifications', true)) {
                vscode.window.showInformationMessage(
                    `已替换: ${result.originalText} -> ${result.replacedText}`
                );
            }
        } else {
            logger.debug(`未找到匹配的规则: ${result.originalText}`);
            
            if (config.get<boolean>('showNotifications', true)) {
                vscode.window.showInformationMessage('未找到匹配的替换规则');
            }
        }
    } catch (error) {
        logger.error('文本替换过程中发生错误:', error);
        vscode.window.showErrorMessage(`文本替换失败: ${error instanceof Error ? error.message : String(error)}`);
    }
}

export function deactivate() {
    logger?.info('Smart Text Replacer 插件正在停用...');
}