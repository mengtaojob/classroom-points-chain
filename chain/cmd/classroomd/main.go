package main

import (
	"fmt"
	"os"

	"classroom.local/chain"
	"classroom.local/chain/cmd/classroomd/cmd"
	clientv2helpers "cosmossdk.io/client/v2/helpers"

	svrcmd "github.com/cosmos/cosmos-sdk/server/cmd"
)

// main 是 classroomd 的入口，使用 Cosmos SDK 执行根命令并将错误返回给调用它的脚本或终端。
func main() {
	rootCmd := cmd.NewRootCmd()
	if err := svrcmd.Execute(rootCmd, clientv2helpers.EnvPrefix, classroom.DefaultNodeHome); err != nil {
		_, _ = fmt.Fprintln(rootCmd.OutOrStderr(), err)
		os.Exit(1)
	}
}
