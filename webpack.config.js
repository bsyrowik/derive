const path = require('path');
const webpack = require('webpack');

module.exports = {
    entry: './src/app.js',
    devtool: 'inline-source-map',
    mode: 'production',
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: 'bundle.js'
    },
    module: {},
    node: {
        fs: 'empty'
    },
    plugins: [
        new webpack.EnvironmentPlugin({CARTO_API_KEY: ''}),
    ],
};
