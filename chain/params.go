package classroom

import (
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/codec/types"
)

// EncodingConfig 汇总应用的编码组件。NewRootCmd 用它让 CLI 与节点使用相同的消息格式和签名配置。
type EncodingConfig struct {
	InterfaceRegistry types.InterfaceRegistry // Protobuf 接口与具体消息类型的映射。
	Codec             codec.Codec             // 模块状态与消息的 Protobuf 编解码器。
	TxConfig          client.TxConfig         // 交易编解码和签名模式配置。
	Amino             *codec.LegacyAmino      // 兼容旧版 Amino 编码。
}
