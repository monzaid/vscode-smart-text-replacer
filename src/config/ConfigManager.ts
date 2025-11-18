import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import { Logger } from '../utils/Logger';
import { JSProcessor } from '../processing/JSProcessor';
import {
    ConfigFile,
    ConfigFileMetadata,
    ConfigFileWithMetadata,
    GlobalConfig,
    LanguageConfig,
    RuleConfig,
    MergedRuleConfig,
    MatchOrder,
    MismatchCharStrategy
} from './types';

export class ConfigManager {
    private configs: ConfigFileWithMetadata[] = [];
    private currentConfigId: string | null = null;
    private languageCache: Map<string, MergedRuleConfig[]> = new Map();
    private extensionPath: string;
    private globalStoragePath: string;
    private logger: Logger;
    private jsProcessor: JSProcessor;
    private acClearCallback?: () => void;

    constructor(extensionPath: string, globalStoragePath: string, logger: Logger) {
        this.extensionPath = extensionPath;
        this.globalStoragePath = globalStoragePath;
        this.logger = logger;
        this.jsProcessor = new JSProcessor(logger);
    }

    /**
     * 设置AC自动机清空回调函数
     */
    setACClearCallback(callback: () => void): void {
        this.acClearCallback = callback;
    }

    /**
     * 初始化配置管理器
     */
    async initialize(): Promise<void> {
        await this.loadConfigMetadata();
        await this.loadConfig();
    }

    /**
     * 获取当前配置
     */
    private getCurrentConfig(): ConfigFile | null {
        if (!this.currentConfigId) {
            return null;
        }
        const configWithMetadata = this.configs.find(c => c.metadata.id === this.currentConfigId);
        return configWithMetadata?.config || null;
    }

    /**
     * 获取配置元数据文件路径
     */
    private getConfigMetadataPath(): string {
        return path.join(this.globalStoragePath, 'config-metadata.json');
    }

    /**
     * 加载配置元数据
     */
    private async loadConfigMetadata(): Promise<void> {
        try {
            const metadataPath = this.getConfigMetadataPath();
            if (fs.existsSync(metadataPath)) {
                const metadataContent = fs.readFileSync(metadataPath, 'utf8');
                const metadata = JSON.parse(metadataContent);
                
                // 加载所有配置文件
                this.configs = [];
                for (const meta of metadata.configs || []) {
                    if (fs.existsSync(meta.localPath)) {
                        const configContent = fs.readFileSync(meta.localPath, 'utf8');
                        const config = yaml.load(configContent) as ConfigFile;
                        this.configs.push({
                            metadata: {
                                ...meta,
                                createdAt: new Date(meta.createdAt),
                                updatedAt: new Date(meta.updatedAt)
                            },
                            config
                        });
                    }
                }
                
                this.currentConfigId = metadata.currentConfigId;
                this.logger.debug(`已加载 ${this.configs.length} 个配置文件`);
            }
        } catch (error) {
            this.logger.error('加载配置元数据失败:', error);
        }
    }

    /**
     * 保存配置元数据
     */
    private async saveConfigMetadata(): Promise<void> {
        try {
            this.ensureGlobalStorageDir();
            const metadataPath = this.getConfigMetadataPath();
            const metadata = {
                currentConfigId: this.currentConfigId,
                configs: this.configs.map(c => c.metadata)
            };
            fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2), 'utf8');
            this.logger.debug('配置元数据已保存');
        } catch (error) {
            this.logger.error('保存配置元数据失败:', error);
            throw error;
        }
    }

    /**
     * 获取用户配置文件路径
     */
    private getUserConfigPath(): string {
        return path.join(this.globalStoragePath, 'default.yml');
    }

    /**
     * 获取内置默认配置文件路径
     */
    private getBuiltinConfigPath(): string {
        return path.join(this.extensionPath, 'configs', 'default.yml');
    }

    /**
     * 获取内置默认配置文件路径（公共方法）
     */
    getBuiltinConfigFilePath(): string {
        return this.getBuiltinConfigPath();
    }

    /**
     * 确保全局存储目录存在
     */
    private ensureGlobalStorageDir(): void {
        if (!fs.existsSync(this.globalStoragePath)) {
            fs.mkdirSync(this.globalStoragePath, { recursive: true });
            this.logger.debug(`创建全局存储目录: ${this.globalStoragePath}`);
        }
    }

    /**
     * 初始化用户配置文件
     */
    private async initializeUserConfig(): Promise<void> {
        const userConfigPath = this.getUserConfigPath();
        const builtinConfigPath = this.getBuiltinConfigPath();

        // 如果用户配置文件不存在，从内置配置复制
        if (!fs.existsSync(userConfigPath)) {
            if (!fs.existsSync(builtinConfigPath)) {
                throw new Error(`内置配置文件不存在: ${builtinConfigPath}`);
            }

            this.ensureGlobalStorageDir();
            fs.copyFileSync(builtinConfigPath, userConfigPath);
            this.logger.info(`已创建用户配置文件: ${userConfigPath}`);
        }
    }

    /**
     * 加载配置文件
     */
    private async loadConfig(): Promise<void> {
        try {
            // 如果没有配置文件，初始化默认配置
            if (this.configs.length === 0) {
                await this.initializeDefaultConfig();
            }
            
            // 如果没有当前配置ID，使用第一个配置
            if (!this.currentConfigId && this.configs.length > 0) {
                this.currentConfigId = this.configs[0].metadata.id;
            }
            
            const currentConfig = this.getCurrentConfig();
            if (currentConfig) {
                this.validateConfig(currentConfig);
                this.logger.info(`配置文件加载成功，当前配置: ${this.currentConfigId}`);
            }
            
            // 清空缓存
            this.languageCache.clear();
            
        } catch (error) {
            this.logger.error('加载配置文件失败:', error);
            throw error;
        }
    }

    /**
     * 初始化默认配置
     */
    private async initializeDefaultConfig(): Promise<void> {
        await this.initializeUserConfig();
        const userConfigPath = this.getUserConfigPath();
        const configContent = fs.readFileSync(userConfigPath, 'utf8');
        const config = yaml.load(configContent) as ConfigFile;
        
        const metadata: ConfigFileMetadata = {
            id: 'default',
            name: '默认配置',
            description: '系统默认配置文件',
            source: 'newBuild',
            localPath: userConfigPath,
            createdAt: new Date(),
            updatedAt: new Date()
        };
        
        this.configs.push({ metadata, config });
        this.currentConfigId = 'default';
        await this.saveConfigMetadata();
    }

    /**
     * 验证配置文件格式
     */
    private validateConfig(config: ConfigFile): void {
        if (!config.languages) {
            throw new Error('配置文件缺少 languages 部分');
        }

        // 验证全局配置并且配置默认值
        const global = config.global;
        global.trigger_symbol = global.trigger_symbol || '.';
        global.match_ignore_capital = global.match_ignore_capital || true;
        global.match_prefix = global.match_prefix || '';
        global.match_strategy = global.match_strategy || 'whole';
        global.match_order = global.match_order || 'ltr';
        global.mismatch_char_strategy = global.mismatch_char_strategy || 'retain';
        global.chain_replace_strategy = global.chain_replace_strategy || 'rematch';
        global.enable_chain_replacement = global.enable_chain_replacement !== undefined ? global.enable_chain_replacement : true;
        global.max_chain_depth = global.max_chain_depth || 10;
        // max_match_params 和 min_match_params 保持可选，不设置默认值

        // 验证语言配置
        for (const [languageId, languageConfig] of Object.entries(config.languages)) {
            if (!Array.isArray(languageConfig.rules)) {
                throw new Error(`语言 ${languageId} 的 rules 必须是数组`);
            }

            // 验证规则配置
            for (const rule of languageConfig.rules) {
                if (!rule.name) {
                    throw new Error(`语言 ${languageId} 中存在没有名称的规则`);
                }

                if (!rule.match_mode) {
                    throw new Error(`规则 ${rule.name} 缺少 match_mode`);
                }

                if (!rule.processor && !rule.replacement || rule.processor && rule.replacement) {
                    throw new Error(`规则 ${rule.name} 必须有 processor 或 replacement 之一`);
                }

                // 验证processor的JavaScript代码语法
                if (rule.processor) {
                    const validation = this.jsProcessor.validateCode(rule.processor);
                    if (!validation.valid) {
                        throw new Error(`规则 ${rule.name} 的processor包含无效的JavaScript代码: ${validation.error}`);
                    }
                }

                // 验证custom模式必须有match_pattern
                if (rule.match_mode === 'custom' && (!rule.match_regular_expression && !rule.match_expression_processor)) {
                    throw new Error(`规则 ${rule.name} 使用custom模式时必须提供match_pattern字段`);
                }

                // 验证match_regular_expression的正则表达式语法
                if (rule.match_mode === 'custom' && rule.match_regular_expression) {
                    try {
                        new RegExp(rule.match_regular_expression);
                    } catch (error) {
                        throw new Error(`规则 ${rule.name} 的match_regular_expression不是有效的正则表达式: ${rule.match_regular_expression}`);
                    }
                }

                // 验证match_expression_processor的JavaScript代码语法
                if (rule.match_mode === 'custom' && rule.match_expression_processor) {
                    const validation = this.jsProcessor.validateMatchExpressionCode(rule.match_expression_processor);
                    if (!validation.valid) {
                        throw new Error(`规则 ${rule.name} 的match_expression_processor包含无效的JavaScript代码: ${validation.error}`);
                    }
                }
            }
        }

        this.logger.debug('配置文件验证通过');
    }

    /**
     * 重新加载配置
     */
    async reloadConfig(): Promise<void> {
        // 清空AC自动机缓存
        if (this.acClearCallback) {
            this.acClearCallback();
        }
        
        // 重新加载所有配置文件内容
        await this.reloadAllConfigs();
        
        await this.loadConfig();
    }

    /**
     * 重新加载所有配置文件内容
     */
    private async reloadAllConfigs(): Promise<void> {
        for (const configWithMetadata of this.configs) {
            try {
                const configContent = fs.readFileSync(configWithMetadata.metadata.localPath, 'utf8');
                const config = yaml.load(configContent) as ConfigFile;
                configWithMetadata.config = config;
                this.logger.debug(`重新加载配置文件: ${configWithMetadata.metadata.name}`);
            } catch (error) {
                this.logger.error(`重新加载配置文件失败: ${configWithMetadata.metadata.name}`, error);
            }
        }
    }

    /**
     * 预加载指定语言的配置
     */
    async preloadLanguageConfig(languageId: string): Promise<void> {
        if (this.languageCache.has(languageId)) {
            return; // 已缓存
        }

        const mergedRules = this.getMergedRulesForLanguage(languageId);
        this.languageCache.set(languageId, mergedRules);
        
        this.logger.debug(`已预加载语言 ${languageId} 的配置，共 ${mergedRules.length} 条规则`);
    }

    /**
     * 获取指定语言的合并规则
     */
    private getMergedRulesForLanguage(languageId: string): MergedRuleConfig[] {
        const currentConfig = this.getCurrentConfig();
        if (!currentConfig) {
            throw new Error('配置未初始化');
        }

        const global = currentConfig.global;
        const languageConfig = currentConfig.languages[languageId];

        if (!languageConfig) {
            this.logger.debug(`语言 ${languageId} 没有专门的配置，使用默认配置`);
            return [];
        }

        return languageConfig.rules.map((rule: RuleConfig) => this.mergeRuleConfig(rule, languageConfig, global));
    }

    /**
     * 合并规则配置（三级配置覆盖）
     */
    private mergeRuleConfig(
        rule: RuleConfig,
        languageConfig: LanguageConfig,
        global: GlobalConfig
    ): MergedRuleConfig {
        return {
            ...rule,
            final_trigger_symbol: rule.trigger_symbol || languageConfig.trigger_symbol || global.trigger_symbol,
            final_match_prefix: rule.match_prefix || languageConfig.match_prefix || global.match_prefix,
            final_match_strategy: rule.match_strategy || languageConfig.match_strategy || global.match_strategy,
            final_match_ignore_capital: rule.match_ignore_capital || languageConfig.match_ignore_capital || global.match_ignore_capital,
            final_match_order: rule.match_order || languageConfig.match_order || global.match_order,
            final_max_match_params: rule.max_match_params !== undefined ? rule.max_match_params :
                                  (languageConfig.max_match_params !== undefined ? languageConfig.max_match_params : global.max_match_params),
            final_min_match_params: rule.min_match_params !== undefined ? rule.min_match_params :
                                  (languageConfig.min_match_params !== undefined ? languageConfig.min_match_params : global.min_match_params),
            final_mismatch_char_strategy: rule.mismatch_char_strategy || languageConfig.mismatch_char_strategy || global.mismatch_char_strategy,
            final_chain_replace_strategy: rule.chain_replace_strategy || languageConfig.chain_replace_strategy || global.chain_replace_strategy
        };
    }

    /**
     * 获取指定语言的规则列表
     */
    getRulesForLanguage(languageId: string): MergedRuleConfig[] {
        const cached = this.languageCache.get(languageId);
        if (cached) {
            return cached;
        }

        // 如果没有缓存，立即生成并缓存
        const rules = this.getMergedRulesForLanguage(languageId);
        this.languageCache.set(languageId, rules);
        return rules;
    }

    /**
     * 获取全局配置
     */
    getGlobalConfig(): GlobalConfig | null {
        const currentConfig = this.getCurrentConfig();
        return currentConfig?.global || null;
    }

    /**
     * 获取指定语言的配置
     */
    getLanguageConfig(languageId: string): LanguageConfig | null {
        const currentConfig = this.getCurrentConfig();
        return currentConfig?.languages[languageId] || null;
    }

    /**
     * 检查配置是否已加载
     */
    isConfigLoaded(): boolean {
        return this.getCurrentConfig() !== null;
    }

    /**
     * 获取支持的语言列表
     */
    getSupportedLanguages(): string[] {
        const currentConfig = this.getCurrentConfig();
        return currentConfig ? Object.keys(currentConfig.languages) : [];
    }

    /**
     * 清空缓存
     */
    clearCache(): void {
        this.languageCache.clear();
        this.logger.debug('配置缓存已清空');
    }

    /**
     * 打开用户配置文件进行编辑
     */
    async openUserConfigFile(): Promise<void> {
        try {
            await this.initializeUserConfig();
            const userConfigPath = this.getUserConfigPath();
            
            const document = await vscode.workspace.openTextDocument(userConfigPath);
            await vscode.window.showTextDocument(document);
            
            this.logger.info(`已打开用户配置文件: ${userConfigPath}`);
        } catch (error) {
            this.logger.error('打开用户配置文件失败:', error);
            throw error;
        }
    }

    /**
     * 获取用户配置文件路径（用于显示）
     */
    getUserConfigFilePath(): string {
        return this.getUserConfigPath();
    }

    /**
     * 检查用户配置文件是否存在
     */
    userConfigExists(): boolean {
        return fs.existsSync(this.getUserConfigPath());
    }

    /**
     * 获取配置文件信息
     */
    getConfigFileInfo(): { userPath: string; builtinPath: string; userExists: boolean } {
        return {
            userPath: this.getUserConfigPath(),
            builtinPath: this.getBuiltinConfigPath(),
            userExists: this.userConfigExists()
        };
    }

    // ============================================================
    // 多配置文件管理方法
    // ============================================================

    /**
     * 从URL下载内容
     */
    private downloadFromUrl(url: string): Promise<string> {
        return new Promise((resolve, reject) => {
            const client = url.startsWith('https:') ? https : http;
            
            client.get(url, (response) => {
                if (response.statusCode !== 200) {
                    reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`));
                    return;
                }
                
                let data = '';
                response.on('data', (chunk) => {
                    data += chunk;
                });
                
                response.on('end', () => {
                    resolve(data);
                });
            }).on('error', (error) => {
                reject(error);
            });
        });
    }

    /**
     * 获取所有配置文件列表
     */
    getAllConfigs(): ConfigFileMetadata[] {
        return this.configs.map(c => c.metadata);
    }

    /**
     * 获取当前配置文件ID
     */
    getCurrentConfigId(): string | null {
        return this.currentConfigId;
    }

    /**
     * 切换配置文件
     */
    async switchConfig(configId: string): Promise<void> {
        const config = this.configs.find(c => c.metadata.id === configId);
        if (!config) {
            throw new Error(`配置文件不存在: ${configId}`);
        }

        // 重新加载目标配置文件内容
        try {
            const configContent = fs.readFileSync(config.metadata.localPath, 'utf8');
            const reloadedConfig = yaml.load(configContent) as ConfigFile;
            config.config = reloadedConfig;
            this.logger.debug(`重新加载目标配置文件: ${config.metadata.name}`);
        } catch (error) {
            this.logger.error(`重新加载目标配置文件失败: ${config.metadata.name}`, error);
            throw new Error(`无法加载配置文件: ${config.metadata.name}`);
        }

        this.currentConfigId = configId;
        await this.saveConfigMetadata();
        
        // 清空缓存并重新加载
        this.languageCache.clear();
        if (this.acClearCallback) {
            this.acClearCallback();
        }
        
        this.logger.info(`已切换到配置文件: ${config.metadata.name}`);
    }

    /**
     * 创建新配置文件
     */
    async createConfig(name: string, description?: string): Promise<string> {
        const configId = `config_${Date.now()}`;
        const configPath = path.join(this.globalStoragePath, `${configId}.yml`);
        
        // 复制默认配置作为模板
        const builtinConfigPath = this.getBuiltinConfigPath();
        if (!fs.existsSync(builtinConfigPath)) {
            throw new Error(`内置配置文件不存在: ${builtinConfigPath}`);
        }
        
        this.ensureGlobalStorageDir();
        fs.copyFileSync(builtinConfigPath, configPath);
        
        const configContent = fs.readFileSync(configPath, 'utf8');
        const config = yaml.load(configContent) as ConfigFile;
        
        const metadata: ConfigFileMetadata = {
            id: configId,
            name,
            description,
            source: 'newBuild',
            localPath: configPath,
            createdAt: new Date(),
            updatedAt: new Date()
        };
        
        this.configs.push({ metadata, config });
        await this.saveConfigMetadata();
        
        this.logger.info(`已创建新配置文件: ${name}`);
        return configId;
    }

    /**
     * 从本地文件导入配置
     */
    async importConfigFromFile(filePath: string, name: string, description?: string): Promise<string> {
        if (!fs.existsSync(filePath)) {
            throw new Error(`文件不存在: ${filePath}`);
        }
        
        // 验证配置文件格式
        const configContent = fs.readFileSync(filePath, 'utf8');
        const config = yaml.load(configContent) as ConfigFile;
        this.validateConfig(config);
        
        const configId = `config_${Date.now()}`;
        const localPath = path.join(this.globalStoragePath, `${configId}.yml`);
        
        this.ensureGlobalStorageDir();
        fs.copyFileSync(filePath, localPath);
        
        const metadata: ConfigFileMetadata = {
            id: configId,
            name,
            description,
            source: 'local',
            originalPath: filePath,
            localPath,
            createdAt: new Date(),
            updatedAt: new Date()
        };
        
        this.configs.push({ metadata, config });
        await this.saveConfigMetadata();
        
        this.logger.info(`已从本地文件导入配置: ${name}`);
        return configId;
    }

    /**
     * 从URL导入配置
     */
    async importConfigFromUrl(url: string, name: string, description?: string): Promise<string> {
        try {
            const configContent = await this.downloadFromUrl(url);
            const config = yaml.load(configContent) as ConfigFile;
            this.validateConfig(config);
            
            const configId = `config_${Date.now()}`;
            const localPath = path.join(this.globalStoragePath, `${configId}.yml`);
            
            this.ensureGlobalStorageDir();
            fs.writeFileSync(localPath, configContent, 'utf8');
            
            const metadata: ConfigFileMetadata = {
                id: configId,
                name,
                description,
                source: 'url',
                originalPath: url,
                localPath,
                createdAt: new Date(),
                updatedAt: new Date()
            };
            
            this.configs.push({ metadata, config });
            await this.saveConfigMetadata();
            
            this.logger.info(`已从URL导入配置: ${name}`);
            return configId;
        } catch (error) {
            this.logger.error(`从URL导入配置失败: ${url}`, error);
            throw error;
        }
    }

    /**
     * 更新配置文件
     */
    async updateConfig(configId: string, forceOverwrite: boolean = false): Promise<void> {
        const configWithMetadata = this.configs.find(c => c.metadata.id === configId);
        if (!configWithMetadata) {
            throw new Error(`配置文件不存在: ${configId}`);
        }
        
        const metadata = configWithMetadata.metadata;
        if (metadata.source === 'newBuild') {
            throw new Error('新建的配置文件无法更新');
        }
        
        if (!metadata.originalPath) {
            throw new Error('配置文件缺少原始路径信息');
        }
        
        let newConfigContent: string;
        
        if (metadata.source === 'local') {
            if (!fs.existsSync(metadata.originalPath)) {
                throw new Error(`原始文件不存在: ${metadata.originalPath}`);
            }
            newConfigContent = fs.readFileSync(metadata.originalPath, 'utf8');
        } else if (metadata.source === 'url') {
            newConfigContent = await this.downloadFromUrl(metadata.originalPath);
        } else {
            throw new Error(`不支持的配置来源: ${metadata.source}`);
        }
        
        // 验证新配置
        const newConfig = yaml.load(newConfigContent) as ConfigFile;
        this.validateConfig(newConfig);
        
        // 检查是否有冲突
        const currentContent = fs.readFileSync(metadata.localPath, 'utf8');
        if (!forceOverwrite && currentContent !== newConfigContent) {
            // 这里应该返回冲突信息，让调用者决定是否覆盖
            throw new Error('配置文件内容有冲突，需要用户确认是否覆盖');
        }
        
        // 备份当前配置
        await this.createBackup(metadata.localPath);
        
        // 更新配置文件
        fs.writeFileSync(metadata.localPath, newConfigContent, 'utf8');
        
        // 更新元数据
        metadata.updatedAt = new Date();
        configWithMetadata.config = newConfig;
        
        await this.saveConfigMetadata();
        
        // 如果是当前配置，重新加载
        if (configId === this.currentConfigId) {
            this.languageCache.clear();
            if (this.acClearCallback) {
                this.acClearCallback();
            }
        }
        
        this.logger.info(`配置文件已更新: ${metadata.name}`);
    }

    /**
     * 导出配置文件
     */
    async exportConfig(configId: string, exportPath: string): Promise<void> {
        const configWithMetadata = this.configs.find(c => c.metadata.id === configId);
        if (!configWithMetadata) {
            throw new Error(`配置文件不存在: ${configId}`);
        }
        
        fs.copyFileSync(configWithMetadata.metadata.localPath, exportPath);
        this.logger.info(`配置文件已导出到: ${exportPath}`);
    }

    /**
     * 删除配置文件
     */
    async deleteConfig(configId: string): Promise<void> {
        const configIndex = this.configs.findIndex(c => c.metadata.id === configId);
        if (configIndex === -1) {
            throw new Error(`配置文件不存在: ${configId}`);
        }
        
        const configWithMetadata = this.configs[configIndex];
        
        // 不能删除最后一个配置文件
        if (this.configs.length === 1) {
            throw new Error('不能删除最后一个配置文件');
        }
        
        // 删除本地文件
        if (fs.existsSync(configWithMetadata.metadata.localPath)) {
            fs.unlinkSync(configWithMetadata.metadata.localPath);
        }
        
        // 从列表中移除
        this.configs.splice(configIndex, 1);
        
        // 如果删除的是当前配置，切换到第一个配置
        if (configId === this.currentConfigId) {
            this.currentConfigId = this.configs[0].metadata.id;
            this.languageCache.clear();
            if (this.acClearCallback) {
                this.acClearCallback();
            }
        }
        
        await this.saveConfigMetadata();
        this.logger.info(`配置文件已删除: ${configWithMetadata.metadata.name}`);
    }

    /**
     * 打开指定配置文件进行编辑
     */
    async openConfigFile(configId?: string): Promise<void> {
        const targetConfigId = configId || this.currentConfigId;
        if (!targetConfigId) {
            throw new Error('没有可用的配置文件');
        }
        
        const configWithMetadata = this.configs.find(c => c.metadata.id === targetConfigId);
        if (!configWithMetadata) {
            throw new Error(`配置文件不存在: ${targetConfigId}`);
        }
        
        // 在打开编辑前创建备份
        await this.createBackup(configWithMetadata.metadata.localPath);
        
        const document = await vscode.workspace.openTextDocument(configWithMetadata.metadata.localPath);
        await vscode.window.showTextDocument(document);
        
        this.logger.info(`已打开配置文件: ${configWithMetadata.metadata.name}`);
    }

    /**
     * 创建配置文件备份
     */
    private async createBackup(configPath: string): Promise<void> {
        try {
            if (fs.existsSync(configPath)) {
                const backupPath = `${configPath}.backup`;
                fs.copyFileSync(configPath, backupPath);
                this.logger.info(`已创建配置文件备份: ${backupPath}`);
            }
        } catch (error) {
            this.logger.error('创建备份失败:', error);
            // 不抛出错误，备份失败不应该阻止编辑
        }
    }

    /**
     * 获取有备份文件的配置列表
     */
    getConfigsWithBackup(): ConfigFileMetadata[] {
        return this.configs
            .map(c => c.metadata)
            .filter(metadata => {
                const backupPath = `${metadata.localPath}.backup`;
                return fs.existsSync(backupPath);
            });
    }

    /**
     * 恢复配置文件从备份
     */
    async restoreConfigFromBackup(configId: string): Promise<void> {
        const configWithMetadata = this.configs.find(c => c.metadata.id === configId);
        if (!configWithMetadata) {
            throw new Error(`配置文件不存在: ${configId}`);
        }

        const metadata = configWithMetadata.metadata;
        const backupPath = `${metadata.localPath}.backup`;
        
        if (!fs.existsSync(backupPath)) {
            throw new Error(`备份文件不存在: ${backupPath}`);
        }

        // 验证备份文件格式
        const backupContent = fs.readFileSync(backupPath, 'utf8');
        const backupConfig = yaml.load(backupContent) as ConfigFile;
        this.validateConfig(backupConfig);

        // 恢复配置文件
        fs.copyFileSync(backupPath, metadata.localPath);
        
        // 更新内存中的配置
        configWithMetadata.config = backupConfig;
        metadata.updatedAt = new Date();
        
        await this.saveConfigMetadata();
        
        // 如果是当前配置，重新加载
        if (configId === this.currentConfigId) {
            this.languageCache.clear();
            if (this.acClearCallback) {
                this.acClearCallback();
            }
        }
        
        this.logger.info(`配置文件已从备份恢复: ${metadata.name}`);
    }
}