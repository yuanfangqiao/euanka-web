module.exports = {
    chainWebpack: config => {
      config.module
        .rule("wasm")
        .test(/\.wasm$/)
        .use("file-loader")
        .loader("file-loader")
        .options({ name: "[name].[hash:8].[ext]" });
    },
    configureWebpack: {
      experiments: {
        asyncWebAssembly: true
      }
    }
  };