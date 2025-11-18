import { Logger } from '../utils/Logger';
import { MergedRuleConfig } from '../config/types';

/**
 * AC自动机构建策略枚举
 */
export enum BuildStrategy {
    /** 顺序构建（从左到右） */
    ORDER = 'order',
    /** 逆序构建（从右到左） */
    REORDER = 'reorder'
}

/**
 * AC自动机节点
 */
class TrieNode {
    children: Map<string, TrieNode> = new Map();
    fail: TrieNode | null = null;
    output: MergedRuleConfig[] = [];
    isEndOfPattern: boolean = false;
    
    constructor() {}
}

/**
 * AC自动机实现
 * 用于高效匹配多个模式串（触发符号+规则名）
 */
export class AhoCorasick {
    private root: TrieNode;
    private logger: Logger;
    private patterns: Map<string, MergedRuleConfig> = new Map();
    private strategy: BuildStrategy;

    constructor(logger: Logger, strategy: BuildStrategy = BuildStrategy.ORDER) {
        this.logger = logger;
        this.root = new TrieNode();
        this.strategy = strategy;
    }

    /**
     * 构建AC自动机
     * @param rules 规则列表
     */
    buildAutomaton(rules: MergedRuleConfig[]): void {
        this.logger.debug(`开始构建AC自动机，规则数量: ${rules.length}`);
        
        // 清空之前的数据
        this.root = new TrieNode();
        this.patterns.clear();

        // 第一步：构建Trie树
        this.buildTrie(rules);

        // 第二步：构建失败函数
        this.buildFailureFunction();

        // 第三步：构建输出函数
        this.buildOutputFunction();

        this.logger.debug('AC自动机构建完成');
    }

    /**
     * 构建Trie树
     */
    private buildTrie(rules: MergedRuleConfig[]): void {
        for (const rule of rules) {
            const pattern = rule.final_trigger_symbol + rule.name;
            this.insertPattern(pattern, rule);
        }
    }

    /**
     * 插入模式串到Trie树
     */
    private insertPattern(pattern: string, rule: MergedRuleConfig): void {
        let current = this.root;
        
        // 根据策略决定是顺序还是逆序插入
        const chars = this.strategy === BuildStrategy.REORDER ?
            Array.from(pattern).reverse() : Array.from(pattern);
        
        for (const char of chars) {
            if (!current.children.has(char)) {
                current.children.set(char, new TrieNode());
            }
            current = current.children.get(char)!;
        }
        
        current.isEndOfPattern = true;
        current.output.push(rule);
        
        // 存储原始模式串用于匹配结果
        this.patterns.set(pattern, rule);
        
        const insertedPattern = this.strategy === BuildStrategy.REORDER ?
            chars.join('') : pattern;
        this.logger.debug(`插入模式串: "${pattern}" (${this.strategy}策略: "${insertedPattern}") -> 规则: ${rule.name}`);
    }

    /**
     * 构建失败函数（KMP算法的扩展）
     */
    private buildFailureFunction(): void {
        const queue: TrieNode[] = [];
        
        // 初始化第一层节点的失败函数
        for (const child of this.root.children.values()) {
            child.fail = this.root;
            queue.push(child);
        }

        // BFS构建失败函数
        while (queue.length > 0) {
            const current = queue.shift()!;
            
            for (const [char, child] of current.children) {
                queue.push(child);
                
                // 寻找最长的真后缀
                let temp = current.fail;
                while (temp !== null && !temp.children.has(char)) {
                    temp = temp.fail;
                }
                
                if (temp === null) {
                    child.fail = this.root;
                } else {
                    child.fail = temp.children.get(char)!;
                }
            }
        }
    }

    /**
     * 构建输出函数
     */
    private buildOutputFunction(): void {
        const queue: TrieNode[] = [];
        
        // 初始化队列
        for (const child of this.root.children.values()) {
            queue.push(child);
        }

        // BFS构建输出函数
        while (queue.length > 0) {
            const current = queue.shift()!;
            
            // 将失败节点的输出添加到当前节点
            if (current.fail && current.fail.output.length > 0) {
                current.output.push(...current.fail.output);
            }
            
            for (const child of current.children.values()) {
                queue.push(child);
            }
        }
    }

    /**
     * 搜索文本中的所有匹配
     * @param text 待搜索的文本
     * @returns 匹配结果数组
     */
    search(text: string): MatchResult[] {
        if (this.strategy === BuildStrategy.REORDER) {
            return this.searchRightToLeft(text);
        } else {
            return this.searchLeftToRight(text);
        }
    }

    /**
     * 从左到右搜索匹配（原始逻辑）
     */
    private searchLeftToRight(text: string): MatchResult[] {
        const results: MatchResult[] = [];
        let current = this.root;
        
        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            
            // 根据失败函数跳转
            while (current !== this.root && !current.children.has(char)) {
                current = current.fail!;
            }
            
            // 如果有匹配的字符，移动到下一个节点
            if (current.children.has(char)) {
                current = current.children.get(char)!;
            }
            
            // 检查是否有匹配的模式串
            if (current.output.length > 0) {
                for (const rule of current.output) {
                    const pattern = rule.final_trigger_symbol + rule.name;
                    const startPos = i - pattern.length + 1;
                    
                    results.push({
                        rule,
                        pattern,
                        startPosition: startPos,
                        endPosition: i + 1,
                        matchedText: text.substring(startPos, i + 1)
                    });
                }
            }
        }
        
        this.logger.debug(`AC自动机从左到右搜索完成，找到 ${results.length} 个匹配`);
        return results;
    }

    /**
     * 从右到左搜索匹配
     * 特殊点：原始字符串的最后一个字符一定要匹配成功
     */
    private searchRightToLeft(text: string): MatchResult[] {
        const results: MatchResult[] = [];
        let current = this.root;
        
        // 从右到左遍历文本
        for (let i = text.length - 1; i >= 0; i--) {
            const char = text[i];
            
            // 根据失败函数跳转
            while (current !== this.root && !current.children.has(char)) {
                current = current.fail!;
            }
            
            // 如果有匹配的字符，移动到下一个节点
            if (current.children.has(char)) {
                current = current.children.get(char)!;
            }
            
            // 检查是否有匹配的模式串
            if (current.output.length > 0) {
                for (const rule of current.output) {
                    const pattern = rule.final_trigger_symbol + rule.name;
                    const patternLength = pattern.length;
                    const startPos = i;
                    const endPos = i + patternLength;
                    
                    results.push({
                        rule,
                        pattern,
                        startPosition: startPos,
                        endPosition: endPos,
                        matchedText: text.substring(startPos, endPos)
                    });
                }
            }
        }
        
        this.logger.debug(`AC自动机从右到左搜索完成，找到 ${results.length} 个匹配`);
        return results;
    }

    /**
     * 查找最右侧的匹配（用于文本替换场景）
     * @param text 待搜索的文本
     * @returns 最右侧的匹配结果，如果没有匹配返回null
     */
    findRightmostMatch(text: string): MatchResult | null {
        const matches = this.search(text);
        
        if (matches.length === 0) {
            return null;
        }
        
        let matchResult = matches[0];
        if (this.strategy === BuildStrategy.REORDER) {
            // 对于从右到左匹配策略，找到结束位置最靠右的匹配
            for (const match of matches) {
                if (match.endPosition > match.endPosition) {
                    matchResult = match;
                }
            }
            // 从右到左匹配的特殊逻辑：必须以匹配模式结尾
            // 检查匹配是否在文本末尾
            if (matchResult.endPosition !== text.length) {
                this.logger.error(`匹配策略: ${this.strategy} 没找到必须以匹配模式结尾的匹配结果`)
                return null;
            }
        } else if (this.strategy === BuildStrategy.ORDER) {
            // 对于从左到右匹配策略，找到结束位置最靠左的匹配
            for (const match of matches) {
                if (match.startPosition < match.startPosition) {
                    matchResult = match;
                }
            }
        } else {
            this.logger.error(`匹配策略: ${this.strategy} 非法`)
            return null;
        }
        
        this.logger.debug(`找到匹配: ${matchResult.pattern} at [${matchResult.startPosition}, ${matchResult.endPosition}]`);
        return matchResult;
    }

    /**
     * 获取当前构建策略
     */
    getStrategy(): BuildStrategy {
        return this.strategy;
    }

    /**
     * 设置构建策略
     * 注意：设置新策略后需要重新构建自动机
     */
    setStrategy(strategy: BuildStrategy): void {
        this.strategy = strategy;
        this.logger.debug(`AC自动机策略已设置为: ${strategy}`);
    }

    /**
     * 获取统计信息
     */
    getStats(): {
        totalPatterns: number;
        totalNodes: number;
        maxDepth: number;
    } {
        const totalPatterns = this.patterns.size;
        let totalNodes = 0;
        let maxDepth = 0;
        
        const dfs = (node: TrieNode, depth: number) => {
            totalNodes++;
            maxDepth = Math.max(maxDepth, depth);
            
            for (const child of node.children.values()) {
                dfs(child, depth + 1);
            }
        };
        
        dfs(this.root, 0);
        
        return {
            totalPatterns,
            totalNodes,
            maxDepth
        };
    }

    /**
     * 清空AC自动机
     */
    clear(): void {
        this.root = new TrieNode();
        this.patterns.clear();
        this.logger.debug('AC自动机已清空');
    }
}

/**
 * AC自动机匹配结果
 */
export interface MatchResult {
    rule: MergedRuleConfig;
    pattern: string;
    startPosition: number;
    endPosition: number;
    matchedText: string;
}