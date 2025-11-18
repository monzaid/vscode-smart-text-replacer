/**
 * 匹配模式枚举
 */
export type MatchMode = 'total' | 'word' | 'number' | 'punctuation' | 'nonSpaceString' | 'char' | 'numberChar' | 'nonSpaceChar' | 'sentence' | 'url' | 'englishChar' | 'chineseChar' | 'email' | 'phone' | 'custom';

/**
 * 匹配策略枚举
 */
export type MatchStrategy = 'local' | 'whole';

/**
 * 匹配顺序枚举
 */
export type MatchOrder = 'ltr' | 'rtl';

/**
 * 不匹配字符处理策略枚举
 */
export type MismatchCharStrategy = 'retain' | 'remove';

/**
 * 链式替换处理策略枚举
 */
export type ChainReplaceStrategy = 'rematch' | 'cover' | 'fillin';

/**
 * 触发模式枚举
 */
export type TriggerMode = 'manual' | 'auto';

/**
 * 规则配置接口
 */
export interface RuleConfig {
    /** 规则名称 */
    name: string;
    
    /** 匹配模式 */
    match_mode: MatchMode;
    
    /** 自定义匹配正则表达式（当match_mode为'custom'时必需） */
    match_regular_expression?: string;
    match_expression_processor?: string;
    
    /** 匹配前缀（可选） */
    match_prefix?: string;
    
    /** 匹配策略（可选，覆盖语言级配置） */
    match_strategy?: MatchStrategy;
    
    /** 匹配时是否忽略大小写（可选） */
    match_ignore_capital?: boolean;
    
    /** 触发符号（可选，覆盖语言级配置） */
    trigger_symbol?: string;
    
    /** 匹配顺序（可选，覆盖语言级配置） */
    match_order?: MatchOrder;
    
    /** 最大匹配参数数量（可选，覆盖语言级配置） */
    max_match_params?: number;
    
    /** 最小匹配参数数量（可选，覆盖语言级配置） */
    min_match_params?: number;
    
    /** 不匹配字符处理策略（可选，覆盖语言级配置） */
    mismatch_char_strategy?: MismatchCharStrategy;
    
    /** 链式替换处理策略（可选，覆盖语言级配置） */
    chain_replace_strategy?: ChainReplaceStrategy;
    
    /** JavaScript处理器代码（可选） */
    processor?: string;
    
    /** 模板替换字符串（可选） */
    replacement?: string;
}

/**
 * 语言配置接口
 */
export interface LanguageConfig {
    /** 触发符号（可选，覆盖全局配置） */
    trigger_symbol?: string;
    
    /** 匹配时是否忽略大小写（可选，覆盖全局配置） */
    match_ignore_capital?: boolean;
    
    /** 匹配前缀（可选，覆盖全局配置） */
    match_prefix?: string;
    
    /** 匹配策略（可选，覆盖全局配置） */
    match_strategy?: MatchStrategy;
    
    /** 匹配顺序（可选，覆盖全局配置） */
    match_order?: MatchOrder;
    
    /** 最大匹配参数数量（可选，覆盖全局配置） */
    max_match_params?: number;
    
    /** 最小匹配参数数量（可选，覆盖全局配置） */
    min_match_params?: number;
    
    /** 不匹配字符处理策略（可选，覆盖全局配置） */
    mismatch_char_strategy?: MismatchCharStrategy;
    
    /** 链式替换处理策略（可选，覆盖全局配置） */
    chain_replace_strategy?: ChainReplaceStrategy;
    
    /** 规则列表 */
    rules: RuleConfig[];
}

/**
 * 全局配置接口
 */
export interface GlobalConfig {
    /** 触发符号 */
    trigger_symbol: string;
    
    /** 触发模式 */
    trigger_mode: TriggerMode;
    
    /** 匹配时是否忽略大小写 */
    match_ignore_capital: boolean;
    
    /** 匹配前缀 */
    match_prefix: string;
    
    /** 匹配策略 */
    match_strategy: MatchStrategy;
    
    /** 匹配顺序 */
    match_order: MatchOrder;
    
    /** 最大匹配参数数量（可选，无限制时不设置） */
    max_match_params?: number;
    
    /** 最小匹配参数数量（可选，无限制时不设置） */
    min_match_params?: number;
    
    /** 不匹配字符处理策略 */
    mismatch_char_strategy: MismatchCharStrategy;
    
    /** 链式替换处理策略 */
    chain_replace_strategy: ChainReplaceStrategy;
    
    /** 是否启用链式替换 */
    enable_chain_replacement: boolean;
    
    /** 链式替换最大深度（防止无限循环） */
    max_chain_depth: number;
}

/**
 * 完整配置文件接口
 */
export interface ConfigFile {
    /** 全局配置 */
    global: GlobalConfig;
    
    /** 语言配置映射 */
    languages: Record<string, LanguageConfig>;
}

/**
 * 合并后的规则配置（包含所有继承的配置）
 */
export interface MergedRuleConfig extends RuleConfig {
    /** 最终的触发符号 */
    final_trigger_symbol: string;
    
    /** 最终的匹配前缀 */
    final_match_prefix: string;
    
    /** 最终的匹配策略 */
    final_match_strategy: MatchStrategy;
    
    /** 最终的大小写忽略设置 */
    final_match_ignore_capital: boolean;
    
    /** 最终的匹配顺序 */
    final_match_order: MatchOrder;
    
    /** 最终的最大匹配参数数量 */
    final_max_match_params?: number;
    
    /** 最终的最小匹配参数数量 */
    final_min_match_params?: number;
    
    /** 最终的不匹配字符处理策略 */
    final_mismatch_char_strategy: MismatchCharStrategy;
    
    /** 最终的链式替换处理策略 */
    final_chain_replace_strategy: ChainReplaceStrategy;
}

/**
 * 匹配结果接口
 */
export interface MatchResult {
    /** 是否匹配成功 */
    success: boolean;
    
    /** 匹配的规则（如果成功） */
    rule?: MergedRuleConfig;
    
    /** 提取的参数数组 */
    parameters: string[];
    
    /** 原始匹配文本 */
    originalText: string;

    /** 截断的匹配文本 */
    beforeTriggerText: string;
    
    /** 匹配开始位置 */
    startPosition: number;
    
    /** 匹配结束位置 */
    endPosition: number;
}

/**
 * 处理结果接口
 */
export interface ProcessResult {
    /** 是否处理成功 */
    success: boolean;

    /** 是否匹配成功 */
    matched: boolean;
    
    /** 原始文本 */
    originalText: string;

    /** 前缀文本 */
    prefixText?: string;
    
    /** 替换后的文本 */
    replacedText?: string;
    
    /** 光标位置（相对于替换文本的开始位置） */
    cursorOffset?: number;
    
    /** 多光标位置数组（可选） */
    cursorPositions?: number[];
    
    /** 错误信息（如果失败） */
    error?: string;
}

/**
 * 处理上下文接口
 */
export interface ProcessContext {
    /** 文档语言ID */
    language: string;
    
    /** 文件名 */
    fileName: string;
    
    /** 光标位置 */
    cursorPosition: {
        line: number;
        character: number;
    };
    
    /** 当前行文本 */
    lineText: string;
}

/**
 * 配置文件元数据接口
 */
export interface ConfigFileMetadata {
    /** 配置文件唯一标识符 */
    id: string;
    
    /** 配置文件名称 */
    name: string;
    
    /** 配置文件描述 */
    description?: string;
    
    /** 配置文件来源（local/url/newBuild） */
    source: 'local' | 'url' | 'newBuild';
    
    /** 原始路径或URL(只有local/url类型有) */
    originalPath?: string;
    
    /** 本地存储路径 */
    localPath: string;
    
    /** 创建时间 */
    createdAt: Date;
    
    /** 最后更新时间 */
    updatedAt: Date;
}

/**
 * 带元数据的配置文件接口
 */
export interface ConfigFileWithMetadata {
    /** 元数据 */
    metadata: ConfigFileMetadata;
    
    /** 配置内容 */
    config: ConfigFile;
}