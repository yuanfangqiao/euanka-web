module.exports = {
    chainWebpack: config => {
      config.module
        .rule("wasm")
        .test(/\.wasm$/)
        .use("file-loader")
        .loader("file-loader")
        .options({ name: "[name].[hash:8].[ext]" });

        // 新增ONNX文件规则
        config.module
        .rule("onnx")
        .test(/\.onnx$/)
        .use("file-loader")
        .loader("file-loader")
        .options({
        name: "[name].[hash:8].[ext]",
        outputPath: "", // 输出到public的assets/models目录
        publicPath: ""  // 访问路径前缀
        });
    },
    configureWebpack: {
      experiments: {
        asyncWebAssembly: true
      }
    }
  };