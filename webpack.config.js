//@ts-check
'use strict';

const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');

/** @type {import('webpack').Configuration} */
const config = {
  target: 'node',
  mode: 'none',

  entry: './src/extension.ts',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
  },

  externals: {
    vscode: 'commonjs vscode',
  },

  resolve: {
    extensions: ['.ts', '.js'],
  },

  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader',
          },
        ],
      },
    ],
  },

  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        {
          // Copy tree-sitter-cpp WASM grammar to dist (from tree-sitter-wasms)
          from: path.resolve(
            __dirname,
            'node_modules/tree-sitter-wasms/out/tree-sitter-cpp.wasm'
          ),
          to: path.resolve(__dirname, 'dist/tree-sitter-cpp.wasm'),
          noErrorOnMissing: true,
        },
        {
          // Copy web-tree-sitter WASM runtime to dist
          from: path.resolve(
            __dirname,
            'node_modules/web-tree-sitter/tree-sitter.wasm'
          ),
          to: path.resolve(__dirname, 'dist/tree-sitter.wasm'),
          noErrorOnMissing: true,
        },
      ],
    }),
  ],

  devtool: 'nosources-source-map',
  infrastructureLogging: {
    level: 'log',
  },
};

module.exports = config;
