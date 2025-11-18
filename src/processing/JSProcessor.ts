import { VM } from 'vm2';
import { Logger } from '../utils/Logger';
import { ProcessContext } from '../config/types';

export class JSProcessor {
    private logger: Logger;
    private vm!: VM;

    constructor(logger: Logger) {
        this.logger = logger;
        this.initializeVM();
    }

    /**
     * 初始化VM沙箱环境
     */
    private initializeVM(): void {
        this.vm = new VM({
            timeout: 5000, // 5秒超时
            sandbox: {
                // 提供安全的API
                console: {
                    log: (...args: any[]) => this.logger.debug('JS处理器输出:', ...args),
                    warn: (...args: any[]) => this.logger.warn('JS处理器警告:', ...args),
                    error: (...args: any[]) => this.logger.error('JS处理器错误:', ...args)
                },
                // 提供一些常用的工具函数
                utils: {
                    // 字符串工具
                    capitalize: (str: string) => str.charAt(0).toUpperCase() + str.slice(1),
                    camelCase: (str: string) => str.replace(/[-_\s]+(.)?/g, (_, c) => c ? c.toUpperCase() : ''),
                    snakeCase: (str: string) => str.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`),
                    kebabCase: (str: string) => str.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
                    
                    // 类型检查
                    isNumber: (str: string) => /^\d+$/.test(str),
                    isFloat: (str: string) => /^\d*\.\d+$/.test(str),
                    isIdentifier: (str: string) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(str),
                    
                    // 常用模式
                    extractType: (str: string) => {
                        // 提取C++类型，如 std::vector<int> -> vector, int
                        const match = str.match(/(?:std::)?(\w+)(?:<(.+)>)?/);
                        return match ? { container: match[1], element: match[2] } : null;
                    }
                }
            },
            // 禁用危险的功能
            eval: false,
            wasm: false
        });
    }

    /**
     * 执行JavaScript处理器代码
     */
    async process(
        processorCode: string, 
        parameters: string[], 
        context: ProcessContext
    ): Promise<string | null> {
        try {
            this.logger.debug(`执行JS处理器, 参数:`, parameters);

            // 构建执行代码
            const code = `
                (function(matches, context) {
                    ${processorCode}
                })(${JSON.stringify(parameters)}, ${JSON.stringify(context)})
            `;

            // 执行代码
            const result = this.vm.run(code);

            if (typeof result === 'string') {
                this.logger.debug(`JS处理器执行成功: "${result}"`);
                return result;
            } else if (result === null || result === undefined) {
                this.logger.debug('JS处理器返回null/undefined，跳过此规则');
                return null;
            } else {
                this.logger.warn(`JS处理器返回了非字符串类型: ${typeof result}, 值:`, result);
                return String(result);
            }

        } catch (error) {
            this.logger.error('JS处理器执行失败:', error);
            
            // 重新初始化VM以防止状态污染
            this.initializeVM();
            
            throw new Error(`JavaScript处理器执行失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 验证JavaScript代码语法
     */
    validateCode(code: string): { valid: boolean; error?: string } {
        try {
            // 尝试创建函数来验证语法
            new Function('matches', 'context', code);
            return { valid: true };
        } catch (error) {
            return {
                valid: false,
                error: error instanceof Error ? error.message : String(error)
            };
        }
    }

    /**
     * 验证匹配表达式处理器的JavaScript代码语法
     */
    validateMatchExpressionCode(code: string): { valid: boolean; error?: string } {
        try {
            // 尝试创建函数来验证语法，match_expression_processor的参数是text
            new Function('text', code);
            return { valid: true };
        } catch (error) {
            return {
                valid: false,
                error: error instanceof Error ? error.message : String(error)
            };
        }
    }

    /**
     * 执行匹配表达式处理器代码
     */
    processMatchExpression(processorCode: string, text: string): string[] {
        try {
            this.logger.debug(`执行匹配表达式处理器, 输入文本: "${text}"`);

            // 构建执行代码
            const code = `
                (function(text) {
                    let parameters = [];
                    ${processorCode}
                    return parameters;
                })(${JSON.stringify(text)})
            `;

            // 执行代码
            const result = this.vm.run(code);

            if (Array.isArray(result)) {
                this.logger.debug(`匹配表达式处理器执行成功:`, result);
                return result.map(item => String(item));
            } else {
                this.logger.warn(`匹配表达式处理器返回了非数组类型: ${typeof result}, 值:`, result);
                return [String(result)];
            }

        } catch (error) {
            this.logger.error('匹配表达式处理器执行失败:', error);
            
            // 重新初始化VM以防止状态污染
            this.initializeVM();
            
            throw new Error(`匹配表达式处理器执行失败: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * 测试JavaScript处理器
     */
    async test(
        processorCode: string, 
        testCases: Array<{
            parameters: string[];
            context: ProcessContext;
            expected?: string;
        }>
    ): Promise<Array<{
        input: { parameters: string[]; context: ProcessContext };
        output: string | null;
        error?: string;
        success: boolean;
    }>> {
        const results = [];

        for (const testCase of testCases) {
            try {
                const output = await this.process(
                    processorCode, 
                    testCase.parameters, 
                    testCase.context
                );
                
                results.push({
                    input: {
                        parameters: testCase.parameters,
                        context: testCase.context
                    },
                    output,
                    success: true
                });
            } catch (error) {
                results.push({
                    input: {
                        parameters: testCase.parameters,
                        context: testCase.context
                    },
                    output: null,
                    error: error instanceof Error ? error.message : String(error),
                    success: false
                });
            }
        }

        return results;
    }

    /**
     * 获取处理器代码中使用的参数索引
     */
    getUsedParameterIndices(code: string): number[] {
        const indices: Set<number> = new Set();
        
        // 匹配 matches[n] 模式
        const matchesPattern = /matches\[(\d+)\]/g;
        let match;
        
        while ((match = matchesPattern.exec(code)) !== null) {
            indices.add(parseInt(match[1]));
        }

        return Array.from(indices).sort((a, b) => a - b);
    }

    /**
     * 重置VM环境
     */
    reset(): void {
        this.initializeVM();
        this.logger.debug('JS处理器VM环境已重置');
    }

    /**
     * 销毁处理器
     */
    dispose(): void {
        // vm2没有显式的dispose方法，但我们可以清空引用
        this.vm = null as any;
        this.logger.debug('JS处理器已销毁');
    }
}