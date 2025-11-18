import * as vscode from 'vscode';
import * as path from 'path';
import { ConfigManager } from './ConfigManager';
import { ConfigFileMetadata } from './types';
import { Logger } from '../utils/Logger';

export class ConfigCommands {
    private configManager: ConfigManager;
    private logger: Logger;

    constructor(configManager: ConfigManager, logger: Logger) {
        this.configManager = configManager;
        this.logger = logger;
    }

    /**
     * 格式化配置文件选项，包含详细信息
     */
    private formatConfigOption(config: ConfigFileMetadata, currentConfigId: string | null) {
        // 格式化来源信息
        let sourceInfo = '';
        switch (config.source) {
            case 'newBuild':
                sourceInfo = '新建配置';
                break;
            case 'local':
                sourceInfo = `本地文件: ${config.originalPath}`;
                break;
            case 'url':
                sourceInfo = `远程URL: ${config.originalPath}`;
                break;
        }

        // 格式化时间信息
        const createdTime = config.createdAt.toLocaleString('zh-CN');
        const updatedTime = config.updatedAt.toLocaleString('zh-CN');

        // 构建详细信息
        const details = [
            `来源: ${sourceInfo}`,
            `创建时间: ${createdTime}`,
            `更新时间: ${updatedTime}`
        ];

        // 如果是当前配置，添加标识
        if (config.id === currentConfigId) {
            details.unshift('(当前配置)');
        }

        return {
            label: config.name,
            description: config.description || '',
            detail: details.join(' | '),
            configId: config.id
        };
    }

    /**
     * 管理配置文件 - 主入口命令
     */
    async manageConfigs(): Promise<void> {
        const options = [
            { label: '$(file-add) 新建配置文件', command: 'create' },
            { label: '$(edit) 编辑配置文件', command: 'edit' },
            { label: '$(refresh) 重新加载配置', command: 'reload' },
            { label: '$(sync) 更新配置文件', command: 'update' },
            { label: '$(arrow-swap) 切换配置文件', command: 'switch' },
            { label: '$(export) 导出配置文件', command: 'export' },
            { label: '$(history) 恢复配置文件', command: 'restore' },
            { label: '$(trash) 删除配置文件', command: 'delete' },
            { label: '$(book) 查看配置帮助文档', command: 'help' }
        ];

        const selected = await vscode.window.showQuickPick(options, {
            placeHolder: '选择配置文件管理操作'
        });

        if (!selected) {
            return;
        }

        switch (selected.command) {
            case 'help':
                await this.showHelpDocument();
                break;
            case 'create':
                await this.createConfig();
                break;
            case 'edit':
                await this.editConfig();
                break;
            case 'reload':
                await this.reloadConfig();
                break;
            case 'update':
                await this.updateConfig();
                break;
            case 'restore':
                await this.restoreConfig();
                break;
            case 'switch':
                await this.switchConfig();
                break;
            case 'export':
                await this.exportConfig();
                break;
            case 'delete':
                await this.deleteConfig();
                break;
        }
    }

    /**
     * 新建配置文件
     */
    async createConfig(): Promise<void> {
        try {
            const options = [
                { label: '$(file-add) 创建空白配置', command: 'blank' },
                { label: '$(file-directory) 从本地文件导入', command: 'local' },
                { label: '$(cloud-download) 从URL导入', command: 'url' }
            ];

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择配置文件创建方式'
            });

            if (!selected) {
                return;
            }

            switch (selected.command) {
                case 'blank':
                    await this.createBlankConfig();
                    break;
                case 'local':
                    await this.importFromLocal();
                    break;
                case 'url':
                    await this.importFromUrl();
                    break;
            }
        } catch (error) {
            this.logger.error('创建配置文件失败:', error);
            vscode.window.showErrorMessage(`创建配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 创建空白配置文件
     */
    private async createBlankConfig(): Promise<void> {
        const name = await vscode.window.showInputBox({
            prompt: '请输入配置文件名称',
            placeHolder: '例如: 我的自定义配置'
        });

        if (!name) {
            return;
        }

        const description = await vscode.window.showInputBox({
            prompt: '请输入配置文件描述（可选）',
            placeHolder: '例如: 用于C++开发的配置'
        });

        const configId = await this.configManager.createConfig(name, description);
        vscode.window.showInformationMessage(`配置文件 "${name}" 创建成功！`);
        
        // 询问是否立即编辑
        const edit = await vscode.window.showQuickPick(['是', '否'], {
            placeHolder: '是否立即编辑新创建的配置文件？'
        });

        if (edit === '是') {
            await this.configManager.openConfigFile(configId);
        }
    }

    /**
     * 从本地文件导入
     */
    private async importFromLocal(): Promise<void> {
        const fileUri = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: false,
            canSelectMany: false,
            filters: {
                'YAML文件': ['yml', 'yaml'],
                '所有文件': ['*']
            },
            openLabel: '导入配置文件'
        });

        if (!fileUri || fileUri.length === 0) {
            return;
        }

        const filePath = fileUri[0].fsPath;
        const defaultName = path.basename(filePath, path.extname(filePath));

        const name = await vscode.window.showInputBox({
            prompt: '请输入配置文件名称',
            value: defaultName,
            placeHolder: '例如: 导入的配置'
        });

        if (!name) {
            return;
        }

        const description = await vscode.window.showInputBox({
            prompt: '请输入配置文件描述（可选）',
            placeHolder: '例如: 从本地导入的配置文件'
        });

        const configId = await this.configManager.importConfigFromFile(filePath, name, description);
        vscode.window.showInformationMessage(`配置文件 "${name}" 导入成功！`);
    }

    /**
     * 从URL导入
     */
    private async importFromUrl(): Promise<void> {
        const url = await vscode.window.showInputBox({
            prompt: '请输入配置文件URL',
            placeHolder: 'https://example.com/config.yml'
        });

        if (!url) {
            return;
        }

        const name = await vscode.window.showInputBox({
            prompt: '请输入配置文件名称',
            placeHolder: '例如: 远程配置'
        });

        if (!name) {
            return;
        }

        const description = await vscode.window.showInputBox({
            prompt: '请输入配置文件描述（可选）',
            placeHolder: '例如: 从远程URL导入的配置文件'
        });

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: '正在下载配置文件...',
            cancellable: false
        }, async () => {
            const configId = await this.configManager.importConfigFromUrl(url, name, description);
            vscode.window.showInformationMessage(`配置文件 "${name}" 导入成功！`);
        });
    }

    /**
     * 编辑配置文件
     */
    async editConfig(): Promise<void> {
        try {
            const configs = this.configManager.getAllConfigs();
            if (configs.length === 0) {
                vscode.window.showWarningMessage('没有可用的配置文件');
                return;
            }

            const currentConfigId = this.configManager.getCurrentConfigId();
            const options = configs.map(config => this.formatConfigOption(config, currentConfigId));

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择要编辑的配置文件'
            });

            if (!selected) {
                return;
            }

            await this.configManager.openConfigFile(selected.configId);
        } catch (error) {
            this.logger.error('编辑配置文件失败:', error);
            vscode.window.showErrorMessage(`编辑配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 重新加载配置
     */
    async reloadConfig(): Promise<void> {
        try {
            await this.configManager.reloadConfig();
            vscode.window.showInformationMessage('配置文件已重新加载');
        } catch (error) {
            this.logger.error('重新加载配置失败:', error);
            vscode.window.showErrorMessage(`重新加载配置失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 更新配置文件
     */
    async updateConfig(): Promise<void> {
        try {
            const configs = this.configManager.getAllConfigs().filter(c => c.source !== 'newBuild');
            if (configs.length === 0) {
                vscode.window.showWarningMessage('没有可更新的配置文件（只有从本地文件或URL导入的配置文件可以更新）');
                return;
            }

            const currentConfigId = this.configManager.getCurrentConfigId();
            const options = configs.map(config => this.formatConfigOption(config, currentConfigId));

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择要更新的配置文件'
            });

            if (!selected) {
                return;
            }

            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: '正在更新配置文件...',
                cancellable: false
            }, async () => {
                try {
                    await this.configManager.updateConfig(selected.configId, false);
                    vscode.window.showInformationMessage('配置文件更新成功');
                } catch (error) {
                    if (error instanceof Error && error.message.includes('冲突')) {
                        const choice = await vscode.window.showWarningMessage(
                            '配置文件内容有冲突，是否强制覆盖？',
                            '覆盖',
                            '取消'
                        );
                        
                        if (choice === '覆盖') {
                            await this.configManager.updateConfig(selected.configId, true);
                            vscode.window.showInformationMessage('配置文件已强制更新');
                        }
                    } else {
                        throw error;
                    }
                }
            });
        } catch (error) {
            this.logger.error('更新配置文件失败:', error);
            vscode.window.showErrorMessage(`更新配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 切换配置文件
     */
    async switchConfig(): Promise<void> {
        try {
            const configs = this.configManager.getAllConfigs();
            if (configs.length <= 1) {
                vscode.window.showWarningMessage('只有一个配置文件，无需切换');
                return;
            }

            const currentConfigId = this.configManager.getCurrentConfigId();
            const options = configs.map(config => ({
                label: config.name,
                description: config.description || '',
                detail: config.id === currentConfigId ? '(当前配置)' : '',
                configId: config.id
            }));

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择要切换到的配置文件'
            });

            if (!selected || selected.configId === currentConfigId) {
                return;
            }

            await this.configManager.switchConfig(selected.configId);
            vscode.window.showInformationMessage(`已切换到配置文件: ${selected.label}`);
        } catch (error) {
            this.logger.error('切换配置文件失败:', error);
            vscode.window.showErrorMessage(`切换配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 导出配置文件
     */
    async exportConfig(): Promise<void> {
        try {
            const configs = this.configManager.getAllConfigs();
            if (configs.length === 0) {
                vscode.window.showWarningMessage('没有可导出的配置文件');
                return;
            }

            const currentConfigId = this.configManager.getCurrentConfigId();
            const options = configs.map(config => ({
                label: config.name,
                description: config.description || '',
                detail: config.id === currentConfigId ? '(当前配置)' : '',
                configId: config.id
            }));

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择要导出的配置文件'
            });

            if (!selected) {
                return;
            }

            const saveUri = await vscode.window.showSaveDialog({
                defaultUri: vscode.Uri.file(`${selected.label}.yml`),
                filters: {
                    'YAML文件': ['yml', 'yaml'],
                    '所有文件': ['*']
                },
                saveLabel: '导出配置文件'
            });

            if (!saveUri) {
                return;
            }

            await this.configManager.exportConfig(selected.configId, saveUri.fsPath);
            vscode.window.showInformationMessage(`配置文件已导出到: ${saveUri.fsPath}`);
        } catch (error) {
            this.logger.error('导出配置文件失败:', error);
            vscode.window.showErrorMessage(`导出配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 删除配置文件
     */
    async deleteConfig(): Promise<void> {
        try {
            const configs = this.configManager.getAllConfigs();
            if (configs.length <= 1) {
                vscode.window.showWarningMessage('不能删除最后一个配置文件');
                return;
            }

            const currentConfigId = this.configManager.getCurrentConfigId();
            const options = configs.map(config => this.formatConfigOption(config, currentConfigId));

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择要删除的配置文件'
            });

            if (!selected) {
                return;
            }

            const confirmation = await vscode.window.showWarningMessage(
                `确定要删除配置文件 "${selected.label}" 吗？此操作不可撤销。`,
                '删除',
                '取消'
            );

            if (confirmation !== '删除') {
                return;
            }

            await this.configManager.deleteConfig(selected.configId);
            vscode.window.showInformationMessage(`配置文件 "${selected.label}" 已删除`);
        } catch (error) {
            this.logger.error('删除配置文件失败:', error);
            vscode.window.showErrorMessage(`删除配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 显示配置帮助文档
     */
    async showHelpDocument(): Promise<void> {
        try {
            // 获取内置配置文件路径
            const builtinConfigPath = this.configManager.getBuiltinConfigFilePath();
            
            // 检查文件是否存在
            const fs = require('fs');
            if (!fs.existsSync(builtinConfigPath)) {
                vscode.window.showErrorMessage('配置帮助文档不存在');
                return;
            }

            // 以只读模式打开文档
            const document = await vscode.workspace.openTextDocument(builtinConfigPath);
            const editor = await vscode.window.showTextDocument(document, {
                preview: false,
                viewColumn: vscode.ViewColumn.One
            });

            // 设置编辑器为只读模式
            await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');

            // 显示信息提示
            vscode.window.showInformationMessage(
                '📖 配置帮助文档已打开！这个文件包含了所有功能的详细说明和示例，可以帮助您学习配置语法。',
                '了解'
            );

            this.logger.info('已打开配置帮助文档');
        } catch (error) {
            this.logger.error('打开配置帮助文档失败:', error);
            vscode.window.showErrorMessage(`打开配置帮助文档失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 恢复配置文件
     */
    async restoreConfig(): Promise<void> {
        try {
            const configsWithBackup = this.configManager.getConfigsWithBackup();
            if (configsWithBackup.length === 0) {
                vscode.window.showWarningMessage('没有可恢复的配置文件备份');
                return;
            }

            const currentConfigId = this.configManager.getCurrentConfigId();
            const options = configsWithBackup.map(config => this.formatConfigOption(config, currentConfigId));

            const selected = await vscode.window.showQuickPick(options, {
                placeHolder: '选择要恢复的配置文件'
            });

            if (!selected) {
                return;
            }

            // 确认恢复操作
            const confirm = await vscode.window.showWarningMessage(
                `确定要从备份恢复配置文件 "${selected.label}" 吗？这将覆盖当前的配置文件内容。`,
                { modal: true },
                '确定恢复',
                '取消'
            );

            if (confirm !== '确定恢复') {
                return;
            }

            await this.configManager.restoreConfigFromBackup(selected.configId);
            vscode.window.showInformationMessage(`配置文件 "${selected.label}" 已从备份恢复成功！`);
        } catch (error) {
            this.logger.error('恢复配置文件失败:', error);
            vscode.window.showErrorMessage(`恢复配置文件失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}