import * as vscode from 'vscode';
import { ConfigManager } from '../config/ConfigManager';
import { Logger } from '../utils/Logger';
import { TextMatcher } from '../matching/TextMatcher';
import { TemplateProcessor } from './TemplateProcessor';
import { JSProcessor } from './JSProcessor';
import { ProcessResult, ProcessContext, MatchResult } from '../config/types';

export class TextReplacer {
    private configManager: ConfigManager;
    private logger: Logger;
    private textMatcher: TextMatcher;
    private templateProcessor: TemplateProcessor;
    private jsProcessor: JSProcessor;

    constructor(configManager: ConfigManager, logger: Logger) {
        this.configManager = configManager;
        this.logger = logger;
        this.textMatcher = new TextMatcher(configManager, logger);
        this.templateProcessor = new TemplateProcessor(logger);
        this.jsProcessor = new JSProcessor(logger);
        
        // 设置AC自动机清空回调
        this.configManager.setACClearCallback(() => {
            this.textMatcher.clearACAutomatons();
        });
    }

    /**
     * 处理文本替换
     */
    async processReplacement(editor: vscode.TextEditor): Promise<ProcessResult> {
        try {
            const globalConfig = this.configManager.getGlobalConfig();
            if (!globalConfig) {
                throw new Error('全局配置未加载');
            }

            // 统一使用链式替换逻辑，如果不启用链式替换，则maxDepth=1
            const maxDepth = globalConfig.enable_chain_replacement ? globalConfig.max_chain_depth : 1;
            return await this.processChainReplacement(editor, maxDepth);

        } catch (error) {
            this.logger.error('文本替换处理失败:', error);
            return {
                success: false,
                matched: false,
                originalText: '',
                error: error instanceof Error ? error.message : String(error)
            };
        }
    }

    /**
     * 处理链式替换（递归实现）
     */
    private async processChainReplacement(editor: vscode.TextEditor, maxDepth: number): Promise<ProcessResult> {
        this.logger.debug(`[链式替换] 开始递归处理，最大深度: ${maxDepth}`);
        
        const document = editor.document;
        const position = editor.selection.active;
        const languageId = document.languageId;

        // 获取当前行文本（从开头到光标位置）
        const lineText = document.lineAt(position.line).text;
        const textBeforeCursor = lineText.substring(0, position.character);

        this.logger.debug(`[链式替换] 检查文本: "${textBeforeCursor}"`);

        // 先检查是否命中匹配规则
        const acMatch = await this.textMatcher.findACMatch(textBeforeCursor, languageId);
        
        if (!acMatch) {
            this.logger.debug(`[链式替换] 未找到匹配规则，返回失败`);
            return {
                success: false,
                matched: false,
                originalText: textBeforeCursor,
                error: '未找到匹配的规则'
            };
        }

        // 提取触发符号之前的文本作为参数
        const beforeTrigger = textBeforeCursor.substring(0, acMatch.startPosition);

        this.logger.debug(`[链式替换] 找到匹配规则: ${acMatch.rule.name}, beforeTriggerText: "${beforeTrigger}"`);

        // 如果深度大于1，递归处理beforeTriggerText
        let processedBeforeTriggerText = textBeforeCursor.substring(0, acMatch.startPosition);
        let tempResult = null;
        if (maxDepth > 1 && processedBeforeTriggerText.trim()) {
            this.logger.debug(`[链式替换] 递归处理beforeTriggerText，剩余深度: ${maxDepth - 1}`);
            
            // 创建临时编辑器状态来处理beforeTriggerText
            tempResult = await this.processChainReplacementForText(
                processedBeforeTriggerText,
                languageId,
                maxDepth - 1
            );
            
            if (tempResult.success && tempResult.replacedText) {
                processedBeforeTriggerText = tempResult.replacedText;
                this.logger.debug(`[链式替换] 递归处理结果: "${processedBeforeTriggerText}"`);
            }
        }
                
        // 根据链式替换处理策略处理结果
        let strategy = acMatch.rule.final_chain_replace_strategy;
        this.logger.debug(`[链式替换] 规则替换策略: ${acMatch.rule.final_chain_replace_strategy}`);
        if (tempResult === null || !tempResult.matched) {
            strategy = 'rematch';
        }
        this.logger.debug(`[链式替换] 应用链式替换策略: ${strategy}`);
            
        let matchResult = null;
        if (strategy === 'rematch') {
            // 重新匹配：使用替换结果+触发符号+规则名重新匹配
            const rematchText = `${processedBeforeTriggerText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            this.logger.debug(`[链式替换] 重新匹配文本: "${rematchText}"`);
            
            matchResult = await this.textMatcher.findMatch(rematchText, languageId);
        } else if (strategy === 'cover') {
            const originalText = `${processedBeforeTriggerText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            matchResult = {
                success: true,
                rule: acMatch.rule,
                // 覆盖：构造新的matchResult，参数只有替换结果
                parameters: [processedBeforeTriggerText],
                originalText: originalText,
                beforeTriggerText: processedBeforeTriggerText,
                startPosition: 0,
                endPosition: originalText.length
            };
            this.logger.debug(`[链式替换] 覆盖策略，新参数: [${processedBeforeTriggerText}]`);
        } else if (strategy === 'fillin') {
            const originalText = `${processedBeforeTriggerText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            // 重新匹配：使用上一次的前缀文本+触发符号+规则名重新匹配
            const rematchText = `${tempResult?.prefixText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            this.logger.debug(`[链式替换] 重新匹配文本: "${rematchText}"`);

            matchResult = await this.textMatcher.findMatch(rematchText, languageId);
            matchResult = {
                success: true,
                rule: matchResult.rule,
                parameters: [...matchResult.parameters, processedBeforeTriggerText.substring(tempResult?.prefixText?.length ?? 0)],
                originalText: originalText,
                beforeTriggerText: processedBeforeTriggerText,
                startPosition: matchResult.success ? matchResult.startPosition : 0,
                endPosition: originalText.length
            };
            this.logger.debug(`[链式替换] 填充策略，新参数: `, matchResult.parameters);
        }

        const finalResult = await this.processSingleReplacementForText(
            matchResult,
            languageId,
            editor
        );

        this.logger.debug(`[链式替换] 最终处理结果:`, finalResult);
        return finalResult;
    }

    /**
     * 处理指定文本的链式替换（不直接操作编辑器）
     */
    private async processChainReplacementForText(
        text: string,
        languageId: string,
        maxDepth: number
    ): Promise<ProcessResult> {
        this.logger.debug(`[链式替换文本] 处理文本: "${text}", 深度: ${maxDepth}`);
        
        if (maxDepth <= 0) {
            return {
                success: true,
                matched: false,
                originalText: text,
                replacedText: text,
                cursorOffset: text.length
            };
        }

        // 检查文本是否匹配规则
        const acMatch = await this.textMatcher.findACMatch(text, languageId);
        
        if (!acMatch) {
            this.logger.debug(`[链式替换文本] 未找到匹配规则，返回原文本`);
            return {
                success: true,
                matched: false,
                originalText: text,
                replacedText: text,
                cursorOffset: text.length
            };
        }

        this.logger.debug(`[链式替换文本] 找到匹配规则: ${acMatch.rule.name}`);

        // 递归处理beforeTriggerText
        let processedBeforeTriggerText = text.substring(0, acMatch.startPosition);
        let tempResult = null;
        if (maxDepth > 1 && processedBeforeTriggerText.trim()) {
            tempResult = await this.processChainReplacementForText(
                processedBeforeTriggerText,
                languageId,
                maxDepth - 1
            );
            
            if (tempResult.success && tempResult.replacedText) {
                processedBeforeTriggerText = tempResult.replacedText;
            }
        }

        // 根据链式替换处理策略处理结果
        let strategy = acMatch.rule.final_chain_replace_strategy;
        this.logger.debug(`[链式替换] 规则替换策略: ${acMatch.rule.final_chain_replace_strategy}`);
        if (tempResult === null || !tempResult.matched) {
            strategy = 'rematch';
        }
        this.logger.debug(`[链式替换] 应用链式替换策略: ${strategy}`);
            
        let matchResult = null;
        if (strategy === 'rematch') {
            // 重新匹配：使用替换结果+触发符号+规则名重新匹配
            const rematchText = `${processedBeforeTriggerText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            this.logger.debug(`[链式替换] 重新匹配文本: "${rematchText}"`);
            
            matchResult = await this.textMatcher.findMatch(rematchText, languageId);
        } else if (strategy === 'cover') {
            const originalText = `${processedBeforeTriggerText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            matchResult = {
                success: true,
                rule: acMatch.rule,
                // 覆盖：构造新的matchResult，参数只有替换结果
                parameters: [processedBeforeTriggerText],
                originalText: originalText,
                beforeTriggerText: processedBeforeTriggerText,
                startPosition: 0,
                endPosition: originalText.length
            };
            this.logger.debug(`[链式替换] 覆盖策略，新参数: [${processedBeforeTriggerText}]`);
        } else if (strategy === 'fillin') {
            const originalText = `${processedBeforeTriggerText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            // 重新匹配：使用上一次的前缀文本+触发符号+规则名重新匹配
            const rematchText = `${tempResult?.prefixText}${acMatch.rule.final_trigger_symbol}${acMatch.rule.name}`;
            this.logger.debug(`[链式替换] 重新匹配文本: "${rematchText}"`);

            matchResult = await this.textMatcher.findMatch(rematchText, languageId);
            matchResult = {
                success: true,
                rule: matchResult.rule,
                parameters: [...matchResult.parameters, processedBeforeTriggerText.substring(tempResult?.prefixText?.length ?? 0)],
                originalText: originalText,
                beforeTriggerText: processedBeforeTriggerText,
                startPosition: matchResult.success ? matchResult.startPosition : 0,
                endPosition: originalText.length
            };
            this.logger.debug(`[链式替换] 填充策略，新参数: `, matchResult.parameters);
        }

        return await this.processSingleReplacementForText(
            matchResult,
            languageId,
            null // 不操作编辑器
        );
    }

    /**
     * 处理单次替换
     */
    private async processSingleReplacement(editor: vscode.TextEditor): Promise<ProcessResult> {
        const document = editor.document;
        const position = editor.selection.active;
        const languageId = document.languageId;

        // 获取当前行文本（从开头到光标位置）
        const lineText = document.lineAt(position.line).text;
        const textBeforeCursor = lineText.substring(0, position.character);

        this.logger.debug(`处理单次文本替换: 语言=${languageId}, 文本="${textBeforeCursor}"`);

        // 匹配规则
        const matchResult = await this.textMatcher.findMatch(textBeforeCursor, languageId);

        if (!matchResult.success || !matchResult.rule) {
            return {
                success: false,
                matched: false,
                originalText: textBeforeCursor,
                error: '未找到匹配的规则'
            };
        }

        // 使用processSingleReplacementForText处理并操作编辑器
        const result = await this.processSingleReplacementForText(
            matchResult,
            languageId,
            editor
        );

        return result;
    }

    /**
     * 处理指定文本和规则的单次替换
     */
    private async processSingleReplacementForText(
        matchResult: MatchResult  | null,
        languageId: string,
        editor: vscode.TextEditor | null
    ): Promise<ProcessResult> {
        if (matchResult === null || !matchResult.rule) {
            return {
                success: false,
                matched: false,
                originalText: '',
                error: `入参异常: rule empty!`
            };
        }
        const rule = matchResult.rule;
        this.logger.debug(`[单次替换文本] 处理文本: "${matchResult.beforeTriggerText}", 规则: ${rule.name}`);

        // 创建处理上下文
        const context: ProcessContext = {
            language: languageId,
            fileName: editor?.document.fileName || '',
            cursorPosition: {
                line: editor?.selection.active.line || 0,
                character: editor?.selection.active.character || 0
            },
            lineText: matchResult.beforeTriggerText
        };

        // 应用参数数量限制和匹配顺序
        const processedParameters = this.textMatcher.applyParameterLimits(matchResult.parameters, rule);
        
        // 检查参数处理后是否满足要求
        if (processedParameters.length === 0 && rule.final_min_match_params !== undefined && rule.final_min_match_params > 0) {
            return {
                success: false,
                matched: false,
                originalText: matchResult.beforeTriggerText,
                error: `参数数量不足，需要至少 ${rule.final_min_match_params} 个参数`
            };
        }

        this.logger.debug(`[单次替换文本] 参数处理后:`, processedParameters);

        // 根据匹配策略获取参数分组
        const parametersGroups = this.textMatcher.getMatchParametersGroup(
            processedParameters,
            rule.final_match_strategy
        );

        // 对每个参数分组单独处理生成替换文本
        const localResult = await this.processLocalStrategy(
            editor,
            matchResult,
            parametersGroups,
            context
        );

        this.logger.debug(`[单次替换文本] 替换结果: "${localResult.finalText}"`);

        return {
            success: true,
            matched: true,
            originalText: matchResult.originalText,
            prefixText: localResult.prefixText,
            replacedText: localResult.finalText,
            cursorOffset: localResult.cursorPositions[0] || localResult.finalText.length,
            cursorPositions: localResult.cursorPositions
        };
    }

    /**
     * 执行实际的文本替换操作
     */
    private async performTextReplacement(
        editor: vscode.TextEditor,
        startPos: number,
        endPos: number,
        replacementText: string,
        cursorOffset: number
    ): Promise<void> {
        const document = editor.document;
        const currentLine = editor.selection.active.line;
        
        // 计算替换范围
        const startPosition = new vscode.Position(currentLine, startPos);
        const endPosition = new vscode.Position(currentLine, endPos);
        const range = new vscode.Range(startPosition, endPosition);

        // 执行替换
        await editor.edit(editBuilder => {
            editBuilder.replace(range, replacementText);
        });

        // 设置光标位置
        const newCursorPosition = this.calculateCursorPosition(
            currentLine,
            startPos,
            replacementText,
            cursorOffset
        );
        editor.selection = new vscode.Selection(newCursorPosition, newCursorPosition);

        this.logger.debug(`文本替换完成: 范围[${startPos}, ${endPos}] -> "${replacementText}", 光标位置: 行${newCursorPosition.line} 列${newCursorPosition.character}`);
    }

    /**
     * 计算光标在多行文本中的正确位置
     */
    private calculateCursorPosition(
        startLine: number,
        startColumn: number,
        replacementText: string,
        cursorOffset: number
    ): vscode.Position {
        // 如果没有光标偏移，放在文本末尾
        if (cursorOffset === replacementText.length) {
            const lines = replacementText.split('\n');
            if (lines.length === 1) {
                // 单行文本
                return new vscode.Position(startLine, startColumn + cursorOffset);
            } else {
                // 多行文本，光标在最后一行的末尾
                const lastLineLength = lines[lines.length - 1].length;
                return new vscode.Position(startLine + lines.length - 1, lastLineLength);
            }
        }

        // 计算光标在文本中的行列位置
        const textBeforeCursor = replacementText.substring(0, cursorOffset);
        const lines = textBeforeCursor.split('\n');
        
        if (lines.length === 1) {
            // 光标在第一行
            return new vscode.Position(startLine, startColumn + cursorOffset);
        } else {
            // 光标在后续行
            const targetLine = startLine + lines.length - 1;
            const targetColumn = lines[lines.length - 1].length;
            return new vscode.Position(targetLine, targetColumn);
        }
    }

    /**
     * 执行多光标文本替换操作
     */
    private async performMultiCursorTextReplacement(
        editor: vscode.TextEditor,
        startPos: number,
        endPos: number,
        replacementText: string,
        cursorPositions: number[]
    ): Promise<void> {
        const document = editor.document;
        const currentLine = editor.selection.active.line;
        
        // 计算替换范围
        const startPosition = new vscode.Position(currentLine, startPos);
        const endPosition = new vscode.Position(currentLine, endPos);
        const range = new vscode.Range(startPosition, endPosition);

        // 执行替换
        await editor.edit(editBuilder => {
            editBuilder.replace(range, replacementText);
        });

        // 计算所有光标位置
        const vscodePositions: vscode.Position[] = [];
        for (const cursorOffset of cursorPositions) {
            const cursorPos = this.calculateCursorPosition(
                currentLine,
                startPos,
                replacementText,
                cursorOffset
            );
            vscodePositions.push(cursorPos);
        }

        // 设置多光标选择
        if (vscodePositions.length > 0) {
            // 创建多个选择区域
            const selections: vscode.Selection[] = vscodePositions.map(pos =>
                new vscode.Selection(pos, pos)
            );
            
            // 设置主选择为第一个光标位置
            editor.selection = selections[0];
            
            // 设置所有选择区域（包括多光标）
            editor.selections = selections;
        }

        this.logger.debug(`多光标文本替换完成: 范围[${startPos}, ${endPos}] -> "${replacementText}", 光标数量: ${cursorPositions.length}`);
        this.logger.debug('光标位置:', vscodePositions.map(pos => `行${pos.line} 列${pos.character}`));
    }

    /**
     * 处理局部匹配策略
     */
    private async processLocalStrategy(
        editor: vscode.TextEditor | null,
        matchResult: any,
        parametersGroups: string[][],
        context: ProcessContext
    ): Promise<{ prefixText: string, finalText: string; cursorPositions: number[] }> {
        this.logger.debug(`[局部策略] 开始处理 ${parametersGroups.length} 个参数组 `, matchResult);
        
        let currentLine = 0;
        
        if (editor) {
            currentLine = editor.selection.active.line;
        }
        // 获取原始文本和前缀文本
        const originalText = matchResult.originalText;
        const prefixText = matchResult.startPosition > 0 ?
            originalText.substring(0, matchResult.startPosition) : '';
        
        this.logger.debug(`[局部策略] 原始文本: "${originalText}", 前缀: "${prefixText}"`);
        
        // 需要排除触发符号和规则名称部分
        const beforeTriggerText = matchResult.startPosition > 0 ?
            matchResult.beforeTriggerText.substring(matchResult.startPosition + matchResult.rule.match_prefix.length + 1)
            : matchResult.beforeTriggerText.substring(matchResult.startPosition);
        
        this.logger.debug(`[局部策略] 不匹配字符策略: ${matchResult.rule.final_mismatch_char_strategy}`);
        
        // 构建替换后的文本
        let finalText = prefixText;
        const cursorPositions: number[] = [];
        
        if (matchResult.rule.final_mismatch_char_strategy === 'retain') {
            // 保留不匹配字符模式
            finalText = await this.processLocalStrategyWithRetain(
                matchResult, parametersGroups, context,
                finalText, cursorPositions, beforeTriggerText
            );
        } else {
            // 删除不匹配字符模式（原有逻辑）
            finalText = await this.processLocalStrategyWithRemove(
                matchResult, parametersGroups, context,
                finalText, cursorPositions
            );
        }
        
        // 如果有编辑器，执行替换
        if (editor) {
            const startPosition = new vscode.Position(currentLine, 0);
            const endPosition = new vscode.Position(currentLine, matchResult.endPosition);
            const range = new vscode.Range(startPosition, endPosition);
            
            await editor.edit(editBuilder => {
                editBuilder.replace(range, finalText);
            });
            
            // 设置多光标
            if (cursorPositions.length > 0) {
                const vscodePositions = cursorPositions.map(pos =>
                    this.calculateCursorPosition(currentLine, 0, finalText, pos)
                );
                
                const selections = vscodePositions.map(pos =>
                    new vscode.Selection(pos, pos)
                );
                
                editor.selection = selections[0];
                editor.selections = selections;
            }
        }
        
        return { prefixText, finalText, cursorPositions };
    }

   /**
 * KMP字符串匹配算法 - 计算next数组
 */
private computeKMPNext(pattern: string): number[] {
    const next: number[] = new Array(pattern.length).fill(0);
    let j = 0;
    
    for (let i = 1; i < pattern.length; i++) {
        while (j > 0 && pattern[i] !== pattern[j]) {
            j = next[j - 1];
        }
        if (pattern[i] === pattern[j]) {
            j++;
        }
        next[i] = j;
    }
    
    return next;
}

/**
 * KMP字符串匹配算法 - 查找模式串在文本中的位置
 */
private kmpSearch(text: string, pattern: string, startPos: number = 0): number {
    if (pattern.length === 0) return -1;
    
    const next = this.computeKMPNext(pattern);
    let j = 0;
    
    for (let i = startPos; i < text.length; i++) {
        while (j > 0 && text[i] !== pattern[j]) {
            j = next[j - 1];
        }
        if (text[i] === pattern[j]) {
            j++;
        }
        if (j === pattern.length) {
            return i - pattern.length + 1; // 返回匹配开始的位置
        }
    }
    
    return -1; // 未找到
}

/**
 * 处理局部策略 - 保留不匹配字符模式
 */
private async processLocalStrategyWithRetain(
    matchResult: any,
    parametersGroups: string[][],
    context: ProcessContext,
    finalText: string,
    cursorPositions: number[],
    originalText: string
): Promise<string> {
    this.logger.debug(`[局部策略-保留] 开始处理保留不匹配字符模式`);
    this.logger.debug(`[局部策略-保留] 原始文本: "${originalText}"`);
    this.logger.debug(`[局部策略-保留] 参数组:`, parametersGroups);
    
    let currentPos = 0; // 当前在originalText中的位置
    
    // 遍历每个参数组
    for (let groupIndex = 0; groupIndex < parametersGroups.length; groupIndex++) {
        const paramGroup = parametersGroups[groupIndex];
        this.logger.debug(`[局部策略-保留] 处理参数组 ${groupIndex}:`, paramGroup);
        
        if (paramGroup.length === 0) {
            continue;
        }
        
        // 使用KMP算法匹配参数组的第一个元素
        const firstParam = paramGroup[0];
        const matchPos = this.kmpSearch(originalText, firstParam, currentPos);
        
        if (matchPos === -1) {
            this.logger.debug(`[局部策略-保留] 未找到匹配: "${firstParam}"`);
            continue;
        }
        
        this.logger.debug(`[局部策略-保留] 在位置 ${matchPos} 找到匹配: "${firstParam}"`);
        
        // 添加匹配开始位置之前的字符（保留不匹配的字符）
        if (matchPos > currentPos) {
            const unmatchedText = originalText.substring(currentPos, matchPos);
            finalText += unmatchedText;
            this.logger.debug(`[局部策略-保留] 添加不匹配字符: "${unmatchedText}"`);
        }
        
        // 记录当前finalText的长度，用于计算光标位置偏移
        const offsetBeforeReplace = finalText.length;
        this.logger.debug(`[局部策略-保留] 替换前偏移量: ${offsetBeforeReplace}`);
        
        // 统一调用processLocalStrategyWithRemove处理参数组
        this.logger.debug(`[局部策略-保留] 调用Remove策略处理参数组`);
        
        // 创建只包含当前参数组的新数组
        const singleGroupArray = [paramGroup];
        
        // 创建临时光标位置数组
        const tempCursorPositions: number[] = [];
        
        // 调用Remove策略处理这个参数组
        const replacedText = await this.processLocalStrategyWithRemove(
            matchResult,
            singleGroupArray,
            context,
            "",
            tempCursorPositions
        );
        
        // 将替换文本添加到finalText
        finalText += replacedText;
        
        // 将临时光标位置加上偏移量后添加到最终光标位置数组
        tempCursorPositions.forEach(pos => {
            const adjustedPos = offsetBeforeReplace + pos;
            cursorPositions.push(adjustedPos);
            this.logger.debug(`[局部策略-保留] 添加光标位置: ${pos} -> ${adjustedPos}`);
        });
        
        // 计算当前参数组在原文中占据的长度
        // 需要找到参数组中所有元素在原文中的位置范围
        let groupEndPos = matchPos;
        for (const param of paramGroup) {
            const paramPos = this.kmpSearch(originalText, param, currentPos);
            if (paramPos !== -1) {
                const paramEndPos = paramPos + param.length;
                if (paramEndPos > groupEndPos) {
                    groupEndPos = paramEndPos;
                }
            }
        }
        
        currentPos = groupEndPos;
        this.logger.debug(`[局部策略-保留] 当前结果: "${finalText}", 当前位置: ${currentPos}`);
    }
    
    // 添加剩余的不匹配字符
    if (currentPos < originalText.length) {
        const remainingText = originalText.substring(currentPos);
        finalText += remainingText;
        this.logger.debug(`[局部策略-保留] 添加剩余字符: "${remainingText}"`);
    }
    
    this.logger.debug(`[局部策略-保留] 最终文本: "${finalText}", 光标位置:`, cursorPositions);
    return finalText;
}

    /**
     * 处理局部策略 - 删除不匹配字符模式（原有逻辑）
     */
    private async processLocalStrategyWithRemove(
        matchResult: any,
        parametersGroups: string[][],
        context: ProcessContext,
        finalText: string,
        cursorPositions: number[]
    ): Promise<string> {
        this.logger.debug(`[局部策略-删除] 开始处理删除不匹配字符模式`);
        
        // 对每个参数组进行处理
        for (let i = 0; i < parametersGroups.length; i++) {
            const paramGroup = parametersGroups[i];
            this.logger.debug(`[局部策略-删除] 处理参数组 ${i}: `, paramGroup);
            
            if (matchResult.rule.processor) {
                // 使用JavaScript处理器
                const jsResult = await this.jsProcessor.process(
                    matchResult.rule.processor,
                    paramGroup,
                    context
                );
                
                if (jsResult) {
                    // 处理光标位置
                    const cursorMatch = jsResult.match(/\$cursor/);
                    if (cursorMatch) {
                        cursorPositions.push(finalText.length + (cursorMatch.index || 0));
                        finalText += jsResult.replace(/\$cursor/, '');
                    } else {
                        finalText += jsResult;
                        cursorPositions.push(finalText.length);
                    }
                }
            } else if (matchResult.rule.replacement) {
                // 使用模板处理器
                const templateResult = this.templateProcessor.processWithCursors(
                    matchResult.rule.replacement,
                    paramGroup
                );
                
                // 添加光标位置（相对于当前finalText的长度）
                templateResult.cursorPositions.forEach(pos => {
                    cursorPositions.push(finalText.length + pos);
                });
                
                finalText += templateResult.text;
            }
            
            // 在参数组之间添加分隔符（如果不是最后一个）
            if (i < parametersGroups.length - 1) {
                finalText += ' ';
            }
        }
        
        this.logger.debug(`[局部策略-删除] 最终文本: "${finalText}", 光标位置:`, cursorPositions);
        return finalText;
    }
}