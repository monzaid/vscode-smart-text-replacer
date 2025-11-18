import { ConfigManager } from '../config/ConfigManager';
import { Logger } from '../utils/Logger';
import { JSProcessor } from '../processing/JSProcessor';
import { MatchResult, MergedRuleConfig, MatchMode } from '../config/types';
import { AhoCorasick, MatchResult as ACMatchResult, BuildStrategy } from './AhoCorasick';

export class TextMatcher {
    private configManager: ConfigManager;
    private logger: Logger;
    private jsProcessor: JSProcessor;
    private acAutomatons: Map<string, AhoCorasick> = new Map();

    constructor(configManager: ConfigManager, logger: Logger) {
        this.configManager = configManager;
        this.logger = logger;
        this.jsProcessor = new JSProcessor(logger);
    }

    /**
     * 查找匹配的规则（使用AC自动机优化）
     */
    async findMatch(text: string, languageId: string): Promise<MatchResult> {
        // 使用AC自动机查找匹配
        const acMatch = await this.findACMatch(text, languageId);
        if (!acMatch) {
            return this.createFailureResult(text);
        }

        // 提取触发符号之前的文本作为参数
        const beforeTrigger = text.substring(0, acMatch.startPosition);
        this.logger.debug(`[AC自动机] 提取参数源文本: "${beforeTrigger}"`);
        
        // 处理匹配前缀逻辑
        const prefixResult = this.handleMatchPrefix(beforeTrigger, acMatch.rule);
        this.logger.debug(`[AC自动机] 前缀处理结果:`, prefixResult);

        return {
            success: true,
            rule: acMatch.rule,
            parameters: prefixResult.parameters,
            originalText: text.substring(0, acMatch.endPosition),
            beforeTriggerText: beforeTrigger,
            startPosition: prefixResult.replaceStartPosition,
            endPosition: acMatch.endPosition
        };
    }

    /**
     * 使用AC自动机查找匹配
     */
    public async findACMatch(text: string, languageId: string): Promise<import('./AhoCorasick').MatchResult | null> {
        this.logger.debug(`[AC自动机] 查找匹配: 文本="${text}", 语言=${languageId}`);

        // 确保语言配置已预加载和AC自动机已构建
        await this.preloadLanguageConfig(languageId);
        
        // 使用AC自动机查找匹配
        const acAutomaton = this.acAutomatons.get(languageId);
        if (!acAutomaton) {
            this.logger.debug(`[AC自动机] 语言 ${languageId} 没有AC自动机`);
            return null;
        }

        this.logger.debug(`[AC自动机] 开始使用AC自动机搜索文本: "${text}"`);

        // 使用AC自动机找到最右侧的匹配
        const acMatch = acAutomaton.findRightmostMatch(text);
        if (!acMatch) {
            this.logger.debug('[AC自动机] AC自动机没有找到匹配');
            return null;
        }

        this.logger.debug(`[AC自动机] AC自动机找到匹配: ${acMatch.pattern} at [${acMatch.startPosition}, ${acMatch.endPosition}]`);
        return acMatch;
    }

    /**
     * 预加载语言配置并构建AC自动机
     */
    async preloadLanguageConfig(languageId: string): Promise<void> {
        // 确保配置管理器已预加载语言配置
        await this.configManager.preloadLanguageConfig(languageId);
        
        // 如果AC自动机还没有构建，则构建它
        if (!this.acAutomatons.has(languageId)) {
            this.buildACAutomaton(languageId);
        }
    }

    /**
     * 为指定语言构建AC自动机
     */
    private buildACAutomaton(languageId: string): void {
        this.logger.debug(`[AC自动机] 开始为语言 ${languageId} 构建AC自动机`);
        
        const rules = this.configManager.getRulesForLanguage(languageId);
        
        if (rules.length === 0) {
            this.logger.debug(`[AC自动机] 语言 ${languageId} 没有规则，跳过AC自动机构建`);
            return;
        }

        this.logger.debug(`[AC自动机] 找到 ${rules.length} 条规则，开始构建AC自动机（从右到左匹配策略）`);
        
        const acAutomaton = new AhoCorasick(this.logger, BuildStrategy.REORDER);
        acAutomaton.buildAutomaton(rules);
        
        this.acAutomatons.set(languageId, acAutomaton);
        
        const stats = acAutomaton.getStats();
        this.logger.debug(`[AC自动机] 为语言 ${languageId} 构建AC自动机完成: ${stats.totalPatterns} 个模式, ${stats.totalNodes} 个节点, 最大深度 ${stats.maxDepth}`);
    }

    /**
     * 创建失败结果
     */
    private createFailureResult(text: string): MatchResult {
        return {
            success: false,
            parameters: [],
            originalText: text,
            beforeTriggerText: text,
            startPosition: 0,
            endPosition: text.length
        };
    }

    /**
     * 处理匹配前缀逻辑
     */
    private handleMatchPrefix(text: string, rule: MergedRuleConfig): {
        parameters: string[];
        replaceStartPosition: number;
    } {
        const matchPrefix = rule.final_match_prefix;
        
        if (!matchPrefix) {
            // 没有匹配前缀，使用原有逻辑
            const parameters = this.extractParameters(text, rule.match_mode, rule);
            return {
                parameters: parameters,
                replaceStartPosition: 0
            };
        }

        this.logger.debug(`[匹配前缀] 处理前缀: "${matchPrefix}", 文本: "${text}"`);

        // 首先用空格分割来查找匹配前缀
        const spaceSplitParts = text.trim().split(/\s+/).filter(part => part.length > 0);
        this.logger.debug(`[匹配前缀] 空格分割结果:`, spaceSplitParts);

        // 找到最后一个匹配前缀的位置
        let lastPrefixIndex = -1;
        const prefixText = rule.final_match_ignore_capital ? matchPrefix?.toLowerCase() : matchPrefix;
        this.logger.debug(`[匹配前缀] 忽略大小写后的前缀: "${prefixText}"`);
        for (let i = spaceSplitParts.length - 1; i >= 0; i--) {
            const partText = rule.final_match_ignore_capital ? spaceSplitParts[i].toLowerCase() : spaceSplitParts[i];
            if (partText === prefixText) {
                lastPrefixIndex = i;
                break;
            }
        }

        if (lastPrefixIndex === -1) {
            // 没有找到匹配前缀，使用所有参数
            this.logger.debug(`[匹配前缀] 未找到前缀 "${matchPrefix}"，使用所有参数`);
            const parameters = this.extractParameters(text, rule.match_mode, rule);
            return {
                parameters: parameters,
                replaceStartPosition: 0
            };
        }

        // 计算最后一个匹配前缀的实际位置
        const replaceStartPosition = this.calculatePrefixPositionBySpaceSplit(text, spaceSplitParts, lastPrefixIndex);
        this.logger.debug(`[匹配前缀] 替换开始位置: ${replaceStartPosition}`);

        // 提取最后一个匹配前缀后的文本
        const afterPrefixText = text.substring(replaceStartPosition + matchPrefix.length).trim();
        this.logger.debug(`[匹配前缀] 前缀后的文本: "${afterPrefixText}"`);

        // 根据规则的match_mode提取参数
        const effectiveParameters = this.extractParameters(afterPrefixText, rule.match_mode, rule);
        this.logger.debug(`[匹配前缀] 有效参数:`, effectiveParameters);

        return {
            parameters: effectiveParameters,
            replaceStartPosition: replaceStartPosition
        };
    }

    /**
     * 根据空格分割结果计算匹配前缀的位置
     */
    private calculatePrefixPositionBySpaceSplit(text: string, spaceSplitParts: string[], prefixIndex: number): number {
        if (prefixIndex < 0 || prefixIndex >= spaceSplitParts.length) {
            return 0;
        }

        let position = 0;
        
        // 逐个查找每个部分在原文本中的位置
        for (let i = 0; i <= prefixIndex; i++) {
            const part = spaceSplitParts[i];
            const partPos = text.indexOf(part, position);
            
            if (partPos === -1) {
                this.logger.debug(`[匹配前缀] 无法找到部分 "${part}" 在位置 ${position} 之后`);
                return position;
            }
            
            if (i === prefixIndex) {
                // 找到目标前缀的位置
                this.logger.debug(`[匹配前缀] 找到前缀 "${part}" 在位置: ${partPos}`);
                return partPos;
            }
            
            // 更新搜索位置到当前部分之后
            position = partPos + part.length;
        }
        
        return position;
    }

    /**
     * 根据匹配模式提取参数
     */
    public extractParameters(text: string, matchMode: MatchMode, rule: MergedRuleConfig): string[] {
        if (!text) {
            return [];
        }

        let parameters: string[] = [];

        switch (matchMode) {
            case 'word':
                // 提取所有单词
                const words = text.match(/\w+/g);
                parameters = words || [];
                break;

            case 'total':
                // 整个字符串作为一个参数
                parameters = [text.trim()];
                break;

            case 'number':
                // 提取所有数字
                const numbers = text.match(/\d+/g);
                parameters = numbers || [];
                break;

            case 'punctuation':
                // 提取所有标点符号
                const punctuations = text.match(/[^\w\s]/g);
                parameters = punctuations || [];
                break;

            case 'nonSpaceString':
                // 按空格分割，但保留所有非空白字符
                parameters = text.trim().split(/\s+/).filter(part => part.length > 0);
                break;
            
            case 'char':
                // 提取所有字符
                const chars = text.match(/./gs);
                parameters = chars || [];
                break;
            
            case 'numberChar':
                // 提取所有数字字符
                const numberChars = text.match(/\d/g);
                parameters = numberChars || [];
                break;
            
            case 'nonSpaceChar':
                // 提取所有非空白字符
                const nonSpaceChars = text.match(/\S/g);
                parameters = nonSpaceChars || [];
                break;

            case 'sentence':
                // 提取所有句子
                parameters = text.trim().split(/[^.!?。！？]+[.!?。！？]+/g).filter(part => part.length > 0);
                break;

            case 'url':
                // 提取所有链接
                const urls = text.match(/https?:\/\/(www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_\+.~#?&//=]*)/g);
                parameters = urls || [];
                break;
            
            case 'englishChar':
                // 提取所有英文字符
                const englishChars = text.match(/[a-z|A-Z]/g);
                parameters = englishChars || [];
                break;
            
            case 'chineseChar':
                // 提取所有中文字符
                const chineseChars = text.match(/[\u4e00-\u9fa5]/g);
                parameters = chineseChars || [];
                break;
                
            case 'email':
                // 提取所有邮箱
                const emails = text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g);
                parameters = emails || [];
                break;
                
            case 'phone':
                // 提取所有手机号
                const phones = text.match(/(\+\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g);
                parameters = phones || [];
                break;

            case 'custom':
                // 自定义正则表达式匹配
                if (!rule || (!rule.match_regular_expression && !rule.match_expression_processor)) {
                    this.logger.warn(`custom模式需要提供match_pattern参数`);
                    parameters = [text.trim()];
                } else if (rule.match_regular_expression) {
                    try {
                        const customRegex = new RegExp(rule.match_regular_expression, 'g');
                        const matches = text.match(customRegex);
                        parameters = matches || [];
                        this.logger.debug(`自定义正则匹配: 模式="${rule.match_regular_expression}", 结果:`, parameters);
                    } catch (error) {
                        this.logger.error(`自定义正则表达式错误: ${rule.match_regular_expression}`, error);
                        parameters = [text.trim()];
                    }
                } else if (rule.match_expression_processor) {
                    try {
                        const result = this.jsProcessor.processMatchExpression(rule.match_expression_processor, text);
                        parameters = result;
                        this.logger.debug(`自定义JavaScript匹配: 代码="${rule.match_expression_processor}", 结果:`, parameters);
                    } catch (error) {
                        this.logger.error(`自定义JavaScript表达式错误: ${rule.match_expression_processor}`, error);
                        parameters = [text.trim()];
                    }
                }
                break;

            default:
                this.logger.warn(`未知的匹配模式: ${matchMode}`);
                parameters = [text.trim()];
                break;
        }

        this.logger.debug(`参数提取: 模式=${matchMode}, 文本="${text}", 结果:`, parameters);
        return parameters;
    }

    /**
     * 应用参数数量限制和匹配顺序
     */
    public applyParameterLimits(parameters: string[], rule: MergedRuleConfig): string[] {
        this.logger.debug(`[参数限制] 原始参数:`, parameters);
        this.logger.debug(`[参数限制] 匹配顺序: ${rule.final_match_order}, 最大数量: ${rule.final_max_match_params}, 最小数量: ${rule.final_min_match_params}`);

        // 检查最小参数数量
        if (rule.final_min_match_params !== undefined && parameters.length < rule.final_min_match_params) {
            this.logger.debug(`[参数限制] 参数数量 ${parameters.length} 小于最小要求 ${rule.final_min_match_params}，匹配失败`);
            return []; // 返回空数组表示匹配失败
        }

        let processedParameters = [...parameters];

        // 应用最大参数数量限制
        if (rule.final_max_match_params !== undefined && processedParameters.length > rule.final_max_match_params) {
            this.logger.debug(`[参数限制] 参数数量 ${processedParameters.length} 超过最大限制 ${rule.final_max_match_params}`);
            
            // 根据匹配顺序决定保留哪些参数
            if (rule.final_match_order === 'rtl') {
                // 从右到左：保留最后的参数
                processedParameters = processedParameters.slice(-rule.final_max_match_params);
                this.logger.debug(`[参数限制] RTL模式，保留最后 ${rule.final_max_match_params} 个参数:`, processedParameters);
            } else if (rule.final_match_order === 'ltr') {
                // 从左到右：保留最前的参数
                processedParameters = processedParameters.slice(0, rule.final_max_match_params);
                this.logger.debug(`[参数限制] LTR模式，保留前 ${rule.final_max_match_params} 个参数:`, processedParameters);
            } else {
                // 未知的匹配顺序，返回空数组
                this.logger.warn(`[参数限制] 未知的匹配顺序: ${rule.final_match_order}`);
                return [];
            }
        }

        this.logger.debug(`[参数限制] 最终参数:`, processedParameters);
        return processedParameters;
    }

    /**
     * 预编译规则（构建AC自动机）
     */
    precompileRules(languageId: string): void {
        this.buildACAutomaton(languageId);
    }

    /**
     * 重建指定语言的AC自动机
     */
    rebuildACAutomaton(languageId: string): void {
        // 清除现有的AC自动机
        if (this.acAutomatons.has(languageId)) {
            this.acAutomatons.get(languageId)!.clear();
            this.acAutomatons.delete(languageId);
        }
        
        // 重新构建
        this.buildACAutomaton(languageId);
        this.logger.debug(`重建语言 ${languageId} 的AC自动机`);
    }

    /**
     * 清空所有AC自动机缓存
     */
    clearACAutomatons(): void {
        for (const [languageId, automaton] of this.acAutomatons) {
            automaton.clear();
        }
        this.acAutomatons.clear();
        this.logger.debug('已清空所有AC自动机缓存');
    }

    /**
     * 获取匹配统计信息
     */
    getMatchStats(languageId: string): {
        totalRules: number;
        rulesByMode: Record<MatchMode, number>;
        rulesWithProcessor: number;
        rulesWithTemplate: number;
        acStats?: {
            totalPatterns: number;
            totalNodes: number;
            maxDepth: number;
        };
    } {
        const rules = this.configManager.getRulesForLanguage(languageId);
        
        const stats = {
            totalRules: rules.length,
            rulesByMode: {
                word: 0,
                total: 0,
                number: 0,
                punctuation: 0,
                nonSpaceString: 0,
                char: 0,
                nonSpaceChar: 0,
                sentence: 0,
                url: 0,
                chineseChar: 0,
                email: 0,
                phone: 0,
                custom: 0
            } as Record<MatchMode, number>,
            rulesWithProcessor: 0,
            rulesWithTemplate: 0
        };

        for (const rule of rules) {
            stats.rulesByMode[rule.match_mode]++;
            if (rule.processor) stats.rulesWithProcessor++;
            if (rule.replacement) stats.rulesWithTemplate++;
        }

        // 添加AC自动机统计信息
        const acAutomaton = this.acAutomatons.get(languageId);
        if (acAutomaton) {
            (stats as any).acStats = acAutomaton.getStats();
        }

        return stats;
    }

    /**
     * 根据匹配策略获取参数分组
     */
    getMatchParametersGroup(parameters: string[], matchStrategy: string): string[][] {
        this.logger.debug(`[匹配策略] 处理参数分组: 策略=${matchStrategy}, 参数:`, parameters);
        
        if (matchStrategy === 'local') {
            // 局部策略：每个参数单独一组
            const groups = parameters.map(param => [param]);
            this.logger.debug(`[匹配策略] 局部策略分组结果:`, groups);
            return groups;
        } else {
            // 整体策略（默认）：所有参数在一组
            const groups = [parameters];
            this.logger.debug(`[匹配策略] 整体策略分组结果:`, groups);
            return groups;
        }
    }
}